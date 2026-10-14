import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import {
  ChunkType,
  Prisma,
  ProfileItemStatus,
  type SectionType,
} from '@prisma/client';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { PrismaService } from '../../../database/prisma.service';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../logger/logger.service';
import { ProfileChunkGeneratorService } from '../../../profile-data/services/profile-chunk-generator.service';
import {
  ExtractionLimiter,
  RequirementExtractorService,
} from '../extraction/requirement-extractor.service';
import { readResponseText } from '../llm/llm-response.util';
import { withThrottleRetry } from '../llm/llm-retry.util';
import { readTokenUsage, resolveModelName } from '../llm/llm-usage.util';
import { sanitizeUntrustedText } from '../llm/untrusted-text.util';
import {
  vectorFromText,
  vectorToText,
} from '../matching/phrase-embedding.service';
import {
  PROFILE_READING_PROMPT_VERSION,
  PROFILE_READING_SYSTEM_PROMPT,
  buildProfileReadingInput,
} from './profile-reading.prompt';
import {
  type ProfileReadingV1,
  ProfileReadingReplyError,
  ProfileReadingSchema,
  type ReadingItemDraft,
  type ReadingItemKind,
  parseProfileReadingReply,
  readingItemDrafts,
} from './profile-reading.schema';

/**
 * First key of the transaction-level advisory lock that serializes the
 * reading claims of one user (the second key is `hashtext(user id)`).
 */
export const PROFILE_READINGS_LOCK_NAMESPACE = 41_208;

/**
 * At most one reading starts per user in this window (minutes); a `running`
 * reading older than it may be taken over. Written into the SQL below.
 */
export const PROFILE_READING_WINDOW_MINUTES = 10;

/**
 * Failed readings of one (user, fingerprint, prompt version) before it is
 * given up: a profile whose reading failed this often is not read again
 * until it changes. `profile_readings.attempts` counts the failures only;
 * taking over a lapsed claim is not one.
 */
export const MAX_READING_ATTEMPTS = 3;

/**
 * How often {@link ProfileReadingService.awaitFreshWithItems} looks for a
 * reading another lane or instance is making.
 */
export const READING_POLL_MS = 2_000;

/** Output cap of the reading call; a reading takes about 3.2k tokens. */
export const PROFILE_READING_MAX_TOKENS = 12_000;

/** The reading call a match run would make now, sized for its estimate. */
export interface ReadingEstimate {
  /** Characters of the system prompt and the user message. */
  promptChars: number;
  /** The active profile items it reads. */
  items: number;
}

/**
 * Expected completion tokens of a reading of `items` profile items: about
 * 100 per item on top of 300 (live: 1272 tokens for 8 items, 3.5k for a
 * 35-item profile), at most the call's output cap.
 */
export function readingCompletionTokens(items: number): number {
  return Math.min(PROFILE_READING_MAX_TOKENS, 300 + 100 * items);
}

/** Longest failure message stored. */
const MAX_ERROR_CHARS = 500;

/** The chunk types of an item that make up the work narrative. */
const NARRATIVE_CHUNK_TYPES = new Set<ChunkType>([
  ChunkType.DESCRIPTION,
  ChunkType.HIGHLIGHT,
  ChunkType.TITLE_ROLE,
]);

/** A usable reading of the user's profile. */
export interface CurrentReading {
  id: string;
  /** The fingerprint of the profile it read (see {@link readingFingerprint}). */
  fingerprint: string;
  reading: ProfileReadingV1;
  /** False when the profile (or the prompt) changed since it was read. */
  fresh: boolean;
}

/** An embedded item of a reading. */
export interface ReadingItem {
  kind: ReadingItemKind;
  text: string;
  evidence: string | null;
  embedding: number[];
}

/** A usable reading with its items of the kinds asked for. */
export type ReadingWithItems = CurrentReading & { items: ReadingItem[] };

/** What one {@link ProfileReadingService.ensureFresh} call did. */
export type ReadingAttempt =
  /** It read the profile and stored the reading. */
  | 'stored'
  /** A done reading of the current profile already exists. */
  | 'already_read'
  /**
   * Another lane or instance holds the claim, or the rate limit refused a
   * new one (or this reading was taken over meanwhile).
   */
  | 'busy'
  /** The current profile failed {@link MAX_READING_ATTEMPTS} times. */
  | 'given_up'
  /** Its reading failed, or it could not start. */
  | 'failed'
  /** The user has no ACTIVE profile item to read. */
  | 'no_profile';

/** What one {@link ProfileReadingService.ensureFresh} call did and used. */
export interface ReadingResult {
  attempt: ReadingAttempt;
  /**
   * Tokens of the reading call this call made (also when its reply was
   * unusable); null when it made none.
   */
  usage: TokenUsage | null;
}

/** How a wait for a fresh reading ended. */
export type ReadingWaitOutcome =
  /** The reading was fresh already: no wait. */
  | 'fresh'
  /** This process's reading (or one done meanwhile) arrived in time. */
  | 'read'
  /** Another holder's reading arrived in time, found by polling. */
  | 'polled'
  | 'given_up'
  | 'failed'
  | 'no_profile'
  /** The deadline passed: the stale reading, if any, is used. */
  | 'timeout'
  /** The caller stopped waiting (its batch ended or was cancelled). */
  | 'aborted';

/** Result of {@link ProfileReadingService.awaitFreshWithItems}. */
export interface ReadingWait {
  /** Fresh when the wait succeeded, else the stale reading or null. */
  reading: ReadingWithItems | null;
  outcome: ReadingWaitOutcome;
  waitedMs: number;
  /**
   * Tokens of the reading call this wait made and saw end (charged to the
   * run that waited); null when another lane or instance read, or the call
   * outlasted the wait.
   */
  usage: TokenUsage | null;
}

const ALL_ITEM_KINDS: ReadingItemKind[] = ['skill', 'industry', 'narrative'];

/** What reads a reading: the client, or one of its transactions. */
type ReadingClient = Pick<
  Prisma.TransactionClient,
  'profileItemVersion' | 'profileReading' | '$queryRaw'
>;

/** An ACTIVE profile item, as read. */
interface ActiveItem {
  id: string;
  section_type: SectionType;
  data: Prisma.JsonValue;
}

/** A reading row this process claimed (status `running`). */
interface Claim {
  id: string;
  /** Its `created_at` when claimed: the guard of every later write. */
  createdAt: Date;
}

/** A claim, or why there is none. */
type ClaimResult =
  | { claim: Claim }
  | { refused: Extract<ReadingAttempt, 'already_read' | 'busy' | 'given_up'> };

/** Resolves after `ms`, or as soon as `signal` aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * The reading fingerprint: `sha256` of the sorted ids of the user's ACTIVE
 * profile versions of every section (the reading reads them all), first 32
 * hex chars. It is also the profile fingerprint each score stores
 * (`ProfileFingerprintService`), so a score made with the reading of the
 * current profile is not outdated.
 */
export function readingFingerprint(versionIds: string[]): string {
  return createHash('sha256')
    .update([...versionIds].sort().join('\n'))
    .digest('hex')
    .slice(0, 32);
}

/** A failure message to store and log: never the reply or profile text. */
function failureMessage(error: unknown): string {
  if (error instanceof ProfileReadingReplyError) {
    return error.message;
  }
  if (error instanceof Error) {
    return sanitizeUntrustedText(
      `${error.name}: ${error.message}`,
      MAX_ERROR_CHARS,
    );
  }
  return 'Unknown error';
}

/**
 * Profile readings (jobs scoring v3): one quality-model call reads the
 * user's whole profile into skills with evidence, industries, role
 * strengths, seniority and stated years; its items are embedded and stored
 * with it. Readings run in the background: {@link current} and
 * {@link currentWithItems} never wait for one; only a match run, itself in
 * the background, waits ({@link awaitFreshWithItems}).
 */
@Injectable()
export class ProfileReadingService {
  /** At most one reading of this process at a time, from claim to store. */
  private readonly readingSlot = new ExtractionLimiter(1);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llmProxy: LlmProxyService,
    private readonly extractor: RequirementExtractorService,
    private readonly chunker: ProfileChunkGeneratorService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * The newest `done` reading of the user's current profile and prompt
   * version. When there is none, the newest `done` reading of any profile
   * (stale), or null; a fresh reading is then started in the background
   * ({@link ensureFresh}, not awaited).
   */
  async current(userId: string): Promise<CurrentReading | null> {
    const found = await this.findCurrent(this.prisma, userId);
    if (!found?.fresh) {
      void this.ensureFresh(userId);
    }
    return found;
  }

  /**
   * {@link current} with the reading's items of `kinds`, read in one
   * REPEATABLE READ transaction: a reading stored meanwhile by another
   * instance, which deletes the older readings and their items, cannot
   * leave the reading without its items.
   */
  async currentWithItems(
    userId: string,
    kinds: ReadingItemKind[] = ALL_ITEM_KINDS,
  ): Promise<ReadingWithItems | null> {
    const found = await this.loadWithItems(userId, kinds);
    if (!found?.fresh) {
      void this.ensureFresh(userId);
    }
    return found;
  }

  /**
   * {@link currentWithItems}, but when the reading is not fresh it waits
   * for a fresh one until `deadline` (epoch ms): it asks for a reading
   * ({@link ensureFresh}) and awaits it when this process makes it; when
   * another lane or instance holds the claim, or the rate limit refuses a
   * new one, it looks for a done reading of the current profile every
   * {@link READING_POLL_MS}. It also looks every {@link READING_POLL_MS}
   * while its own request waits for this process's reading slot, so a
   * reading another instance makes meanwhile is used at once. On a
   * failure, a given-up profile, the deadline or `signal`, it returns the
   * stale reading, if any. Logs one line with the wait and its outcome.
   *
   * For match runs only, which already run in the background: never call
   * it on an HTTP request path.
   */
  async awaitFreshWithItems(
    userId: string,
    kinds: ReadingItemKind[],
    deadline: number,
    signal?: AbortSignal,
  ): Promise<ReadingWait> {
    const startedAt = Date.now();
    const first = await this.loadWithItems(userId, kinds);
    if (first?.fresh) {
      return { reading: first, outcome: 'fresh', waitedMs: 0, usage: null };
    }

    let usage: TokenUsage | null = null;
    const finish = (
      reading: ReadingWithItems | null,
      outcome: ReadingWaitOutcome,
    ): ReadingWait => {
      const waitedMs = Date.now() - startedAt;
      this.logger.log(
        `Waited ${waitedMs} ms for a fresh profile reading of user ${userId}: ${outcome}`,
      );
      return { reading, outcome, waitedMs, usage };
    };

    const polling = new AbortController();
    const stopPolling = () => polling.abort();
    signal?.addEventListener('abort', stopPolling, { once: true });
    let result: ReadingResult | 'timeout' | 'aborted' | ReadingWithItems;
    try {
      result = await Promise.race([
        this.untilDeadline(this.ensureFresh(userId), deadline, signal),
        this.freshFromElsewhere(userId, kinds, polling.signal),
      ]);
    } finally {
      signal?.removeEventListener('abort', stopPolling);
      polling.abort();
    }
    if (result === 'timeout' || result === 'aborted') {
      return finish(first, result);
    }
    if ('fresh' in result) {
      // Read elsewhere while this process's request waited for its turn.
      return finish(result, 'polled');
    }
    usage = result.usage;
    const { attempt } = result;
    if (
      attempt !== 'stored' &&
      attempt !== 'already_read' &&
      attempt !== 'busy'
    ) {
      return finish(first, attempt);
    }

    for (;;) {
      const now = await this.loadWithItems(userId, kinds);
      if (now?.fresh) {
        return finish(now, attempt === 'busy' ? 'polled' : 'read');
      }
      if (signal?.aborted) {
        return finish(first, 'aborted');
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        return finish(first, 'timeout');
      }
      await pause(Math.min(READING_POLL_MS, remaining), signal);
    }
  }

  /**
   * A fresh reading with its items, looked for every
   * {@link READING_POLL_MS} until `signal` aborts; never settles otherwise.
   */
  private async freshFromElsewhere(
    userId: string,
    kinds: ReadingItemKind[],
    signal: AbortSignal,
  ): Promise<ReadingWithItems> {
    for (;;) {
      await pause(READING_POLL_MS, signal);
      if (signal.aborted) {
        return new Promise<never>(() => undefined);
      }
      const found = await this.loadWithItems(userId, kinds);
      if (found?.fresh) {
        return found;
      }
    }
  }

  /**
   * The newest done reading of the current profile (fresh) or else of any
   * profile (stale), with its items of `kinds`, read in one REPEATABLE READ
   * transaction. Starts nothing.
   */
  loadWithItems(
    userId: string,
    kinds: ReadingItemKind[] = ALL_ITEM_KINDS,
  ): Promise<ReadingWithItems | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const reading = await this.findCurrent(tx, userId);
        return (
          reading && {
            ...reading,
            items: await this.readItems(tx, reading.id, kinds),
          }
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * `attempt`'s outcome, or `timeout` at `deadline`, or `aborted` when
   * `signal` aborts; `attempt` itself goes on either way.
   */
  private async untilDeadline(
    attempt: Promise<ReadingResult>,
    deadline: number,
    signal?: AbortSignal,
  ): Promise<ReadingResult | 'timeout' | 'aborted'> {
    const stop = new AbortController();
    const relay = () => stop.abort();
    signal?.addEventListener('abort', relay, { once: true });
    try {
      return await Promise.race([
        attempt,
        pause(Math.max(0, deadline - Date.now()), stop.signal).then(() =>
          signal?.aborted ? ('aborted' as const) : ('timeout' as const),
        ),
      ]);
    } finally {
      signal?.removeEventListener('abort', relay);
      stop.abort();
    }
  }

  /** The embedded items of a reading of the given kinds (all by default), in order. */
  items(
    readingId: string,
    kinds: ReadingItemKind[] = ALL_ITEM_KINDS,
  ): Promise<ReadingItem[]> {
    return this.readItems(this.prisma, readingId, kinds);
  }

  /** {@link current} without starting a reading, through `client`. */
  private async findCurrent(
    client: ReadingClient,
    userId: string,
  ): Promise<CurrentReading | null> {
    const fingerprint = readingFingerprint(
      await this.activeVersionIds(userId, client),
    );

    const fresh = await client.profileReading.findFirst({
      where: {
        auth0_user_id: userId,
        fingerprint,
        prompt_version: PROFILE_READING_PROMPT_VERSION,
        status: 'done',
      },
      select: { id: true, fingerprint: true, reading: true },
    });
    const freshReading = fresh && this.usable(fresh, true);
    if (freshReading) {
      return freshReading;
    }

    const stale = await client.profileReading.findFirst({
      where: { auth0_user_id: userId, status: 'done' },
      orderBy: { created_at: 'desc' },
      select: { id: true, fingerprint: true, reading: true },
    });
    return stale ? this.usable(stale, false) : null;
  }

  private async readItems(
    client: ReadingClient,
    readingId: string,
    kinds: ReadingItemKind[],
  ): Promise<ReadingItem[]> {
    const rows = await client.$queryRaw<
      Array<{
        kind: ReadingItemKind;
        text: string;
        evidence: string | null;
        embedding: string;
      }>
    >`
      SELECT kind, text, evidence, embedding::text AS embedding
      FROM user_content.profile_reading_items
      WHERE reading_id = ${readingId} AND kind = ANY(${kinds}::text[])
      ORDER BY idx
    `;
    return rows.map((row) => ({
      kind: row.kind,
      text: row.text,
      evidence: row.evidence,
      embedding: vectorFromText(row.embedding),
    }));
  }

  /**
   * Reads the user's current profile unless it is read or being read.
   * Resolves when that reading is stored or failed; never rejects. Callers
   * on a request path must not await it.
   *
   * - Claim: a `running` row for (user, fingerprint, prompt version),
   *   inserted with ON CONFLICT DO NOTHING under a per-user advisory lock,
   *   so no instance or lane starts a second call for the same profile. A
   *   `running` row older than {@link PROFILE_READING_WINDOW_MINUTES} may be
   *   taken over, and so may a `failed` one that failed fewer than
   *   {@link MAX_READING_ATTEMPTS} times; after that many failures the
   *   profile is not read again until it changes.
   * - Rate limit: no reading starts while another of the user's readings
   *   started within the window; a profile change inside it is read at the
   *   first call after it.
   * - Turns: the readings of a process run one at a time, each from its
   *   claim to its store; a reading waiting for its turn has claimed
   *   nothing. The model call also waits for a slot of the extraction
   *   limiter.
   * - Failure: the row turns `failed` with the reason (never profile text),
   *   its failure count grows, and the last good reading stays in use.
   * - Success: the user's older done and failed readings are deleted.
   *
   * @returns what this call did ({@link ReadingResult})
   */
  async ensureFresh(userId: string): Promise<ReadingResult> {
    try {
      return await this.refresh(userId);
    } catch (error) {
      this.logger.error(
        `Profile reading for user ${userId} could not start: ${failureMessage(error)}`,
      );
      return { attempt: 'failed', usage: null };
    }
  }

  /**
   * Whether a match run started now would make a reading call: the user
   * has profile items, no done reading of the current profile and prompt
   * version, and that profile has not been given up. For the cost estimate;
   * starts nothing.
   */
  async needsReading(userId: string): Promise<boolean> {
    const versionIds = await this.activeVersionIds(userId);
    if (versionIds.length === 0) {
      return false;
    }
    const row = await this.prisma.profileReading.findFirst({
      where: {
        auth0_user_id: userId,
        fingerprint: readingFingerprint(versionIds),
        prompt_version: PROFILE_READING_PROMPT_VERSION,
      },
      select: { status: true, attempts: true },
    });
    return !(
      row?.status === 'done' ||
      (row?.status === 'failed' && row.attempts >= MAX_READING_ATTEMPTS)
    );
  }

  /**
   * Whether a match run started now could get a reading of the current
   * profile within its wait: one is done or being read, or a new one could
   * start now (the profile is not given up and no other reading of the user
   * started within the {@link PROFILE_READING_WINDOW_MINUTES} rate limit).
   * Starts nothing.
   */
  async canReadSoon(userId: string): Promise<boolean> {
    const versionIds = await this.activeVersionIds(userId);
    if (versionIds.length === 0) {
      return false;
    }
    const [current, recent] = await Promise.all([
      this.prisma.profileReading.findFirst({
        where: {
          auth0_user_id: userId,
          fingerprint: readingFingerprint(versionIds),
          prompt_version: PROFILE_READING_PROMPT_VERSION,
        },
        select: { status: true, attempts: true },
      }),
      this.prisma.profileReading.findFirst({
        where: {
          auth0_user_id: userId,
          created_at: {
            gt: new Date(Date.now() - PROFILE_READING_WINDOW_MINUTES * 60_000),
          },
        },
        select: { id: true },
      }),
    ]);
    if (current?.status === 'done' || current?.status === 'running') {
      return true;
    }
    if (
      current?.status === 'failed' &&
      current.attempts >= MAX_READING_ATTEMPTS
    ) {
      return false;
    }
    return recent === null;
  }

  /**
   * The reading call a match run started now would make, sized from the
   * profile as `read` would send it (the system prompt and
   * `buildProfileReadingInput` of the active items, in the same order);
   * null when it would make none ({@link needsReading}). For the estimate;
   * starts nothing.
   */
  async readingEstimate(userId: string): Promise<ReadingEstimate | null> {
    if (!(await this.needsReading(userId))) {
      return null;
    }
    const items = await this.prisma.profileItemVersion.findMany({
      where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      select: { id: true, section_type: true, data: true },
      orderBy: [{ section_type: 'asc' }, { created_at: 'asc' }, { id: 'asc' }],
    });
    return {
      promptChars:
        PROFILE_READING_SYSTEM_PROMPT.length +
        buildProfileReadingInput(items).length,
      items: items.length,
    };
  }

  /** A stored reading, re-validated; null (logged) when it is unusable. */
  private usable(
    row: { id: string; fingerprint: string; reading: Prisma.JsonValue },
    fresh: boolean,
  ): CurrentReading | null {
    const parsed = ProfileReadingSchema.safeParse(row.reading);
    if (!parsed.success) {
      this.logger.warn(`Profile reading ${row.id} is unusable; ignoring it`);
      return null;
    }
    return {
      id: row.id,
      fingerprint: row.fingerprint,
      reading: parsed.data,
      fresh,
    };
  }

  /** The ids of the user's ACTIVE profile versions, of every section. */
  private async activeVersionIds(
    userId: string,
    client: ReadingClient = this.prisma,
  ): Promise<string[]> {
    const rows = await client.profileItemVersion.findMany({
      where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /**
   * The whole reading runs in this process's reading slot
   * ({@link readingSlot}): a reading waiting for its turn holds no claim, so
   * no claim can lapse in the queue and be read twice. Inside, it claims
   * first, from the version ids alone; only a claimed reading loads the item
   * data and builds the chat model.
   */
  private refresh(userId: string): Promise<ReadingResult> {
    return this.readingSlot.run('normal', () => this.readInSlot(userId));
  }

  private async readInSlot(userId: string): Promise<ReadingResult> {
    const versionIds = await this.activeVersionIds(userId);
    if (versionIds.length === 0) {
      return { attempt: 'no_profile', usage: null };
    }
    const claimed = await this.claim(userId, readingFingerprint(versionIds));
    if ('refused' in claimed) {
      return { attempt: claimed.refused, usage: null };
    }
    const { claim } = claimed;

    this.logger.log(
      `Reading the profile of user ${userId} (${versionIds.length} items, reading ${claim.id})`,
    );
    let modelName = '';
    let usage: TokenUsage | null = null;
    try {
      // The claimed versions (one replaced since is still read: the reading
      // is then stale and read again), in the order the prompt was tested
      // with.
      const items = await this.prisma.profileItemVersion.findMany({
        where: { id: { in: versionIds } },
        select: { id: true, section_type: true, data: true },
        orderBy: [
          { section_type: 'asc' },
          { created_at: 'asc' },
          { id: 'asc' },
        ],
      });
      // No temperature: newer quality models (Sonnet 5.5) reject the
      // parameter, and requirement extraction sends none either.
      const model = this.llmProxy.getChatModel('quality', undefined, {
        maxTokens: PROFILE_READING_MAX_TOKENS,
      });
      modelName = resolveModelName(model);
      const reply = await this.read(model, modelName, items);
      usage = reply.usage;
      const { reading, droppedSkills } = parseProfileReadingReply(reply.text);
      const drafts = readingItemDrafts(reading, this.narrative(items));
      const embeddings = await this.llmProxy.generateEmbeddings(
        drafts.map((draft) => draft.text),
        'search_document',
      );
      const stored = await this.store(
        userId,
        claim,
        modelName,
        reading,
        usage,
        drafts,
        embeddings,
      );
      this.logger.log(
        stored
          ? `Profile reading ${claim.id} done: ${reading.skills.length} skills (${droppedSkills} malformed dropped), ${drafts.length} items, ${usage.promptTokens} in / ${usage.completionTokens} out tokens`
          : `Profile reading ${claim.id} was taken over meanwhile; its result is dropped`,
      );
      return { attempt: stored ? 'stored' : 'busy', usage };
    } catch (error) {
      const message = failureMessage(error);
      await this.fail(claim, modelName, message, usage);
      this.logger.error(`Profile reading ${claim.id} failed: ${message}`);
      return { attempt: 'failed', usage };
    }
  }

  /**
   * Claims the reading of (user, fingerprint) for this process, or says why
   * not: it is read, being read or rate limited (`busy`), or given up (see
   * {@link ensureFresh}). The model is not known yet: `model` is set when
   * the reading is stored or fails.
   */
  private claim(userId: string, fingerprint: string): Promise<ClaimResult> {
    return this.prisma.$transaction(async (tx): Promise<ClaimResult> => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(${PROFILE_READINGS_LOCK_NAMESPACE}::int, hashtext(${userId}))
      `;
      const [existing] = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          attempts: number;
          lapsed: boolean;
        }>
      >`
        SELECT id, status, attempts,
               created_at < (now() AT TIME ZONE 'UTC') - interval '10 minutes' AS lapsed
        FROM user_content.profile_readings
        WHERE auth0_user_id = ${userId}
          AND fingerprint = ${fingerprint}
          AND prompt_version = ${PROFILE_READING_PROMPT_VERSION}
      `;
      if (existing?.status === 'done') {
        return { refused: 'already_read' };
      }
      if (existing?.status === 'running' && !existing.lapsed) {
        return { refused: 'busy' };
      }
      if (
        existing?.status === 'failed' &&
        existing.attempts >= MAX_READING_ATTEMPTS
      ) {
        return { refused: 'given_up' };
      }

      const [recent] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM user_content.profile_readings
        WHERE auth0_user_id = ${userId}
          AND created_at > (now() AT TIME ZONE 'UTC') - interval '10 minutes'
        LIMIT 1
      `;
      if (recent) {
        return { refused: 'busy' };
      }

      const rows = existing
        ? await tx.$queryRaw<Array<{ id: string; created_at: Date }>>`
            UPDATE user_content.profile_readings
            SET status = 'running', model = '', reading = NULL,
                error = NULL, input_tokens = NULL, output_tokens = NULL,
                completed_at = NULL, created_at = now() AT TIME ZONE 'UTC'
            WHERE id = ${existing.id}
              AND (status = 'running'
                   OR (status = 'failed' AND attempts < ${MAX_READING_ATTEMPTS}))
            RETURNING id, created_at
          `
        : await tx.$queryRaw<Array<{ id: string; created_at: Date }>>`
            INSERT INTO user_content.profile_readings
              (id, auth0_user_id, fingerprint, prompt_version, model, status, created_at)
            VALUES (gen_random_uuid()::text, ${userId}, ${fingerprint},
                    ${PROFILE_READING_PROMPT_VERSION}, '', 'running',
                    now() AT TIME ZONE 'UTC')
            ON CONFLICT (auth0_user_id, fingerprint, prompt_version) DO NOTHING
            RETURNING id, created_at
          `;
      // Nothing returned: another instance claimed or took it over first.
      return rows[0]
        ? { claim: { id: rows[0].id, createdAt: rows[0].created_at } }
        : { refused: 'busy' };
    });
  }

  /**
   * The model call, in a slot of the shared quality-model limiter. It runs
   * inside {@link readingSlot}, so the readings of this process never hold
   * more than one of the shared slots.
   */
  private async read(
    model: BaseChatModel,
    modelName: string,
    items: ActiveItem[],
  ): Promise<{ text: string; usage: TokenUsage }> {
    const input = buildProfileReadingInput(items);
    // A match run is waiting on it: ahead of the bulk extractions.
    const response = await this.extractor.runQualityModelCall('high', () =>
      withThrottleRetry(
        () =>
          model.invoke([
            new SystemMessage(PROFILE_READING_SYSTEM_PROMPT),
            new HumanMessage(input),
          ]),
        {
          onRetry: (attempt, delayMs) =>
            this.logger.warn(
              `Profile reading call was throttled; retry ${attempt} in ${delayMs}ms`,
            ),
        },
      ),
    );
    const text = readResponseText(response.content);
    return {
      text,
      usage: readTokenUsage(response, modelName, {
        prompt: `${PROFILE_READING_SYSTEM_PROMPT}\n${input}`,
        completion: text,
      }),
    };
  }

  /** The DESCRIPTION, HIGHLIGHT and TITLE_ROLE chunk texts of the items. */
  private narrative(items: ActiveItem[]): string[] {
    return items.flatMap((item) =>
      this.chunker
        .generateChunks(item.data, item.section_type)
        .filter((chunk) => NARRATIVE_CHUNK_TYPES.has(chunk.type))
        .map((chunk) => chunk.text),
    );
  }

  /**
   * Stores a finished reading and its items in one transaction, only while
   * the claim still holds (status `running`, same `created_at`), and deletes
   * the user's older done and failed readings.
   *
   * @returns false when the claim was taken over meanwhile (nothing written)
   */
  private store(
    userId: string,
    claim: Claim,
    model: string,
    reading: ProfileReadingV1,
    usage: TokenUsage,
    drafts: ReadingItemDraft[],
    embeddings: number[][],
  ): Promise<boolean> {
    return this.prisma.$transaction(
      async (tx) => {
        const updated = await tx.$executeRaw`
          UPDATE user_content.profile_readings
          SET status = 'done', model = ${model},
              reading = ${JSON.stringify(reading)}::jsonb,
              input_tokens = ${usage.promptTokens},
              output_tokens = ${usage.completionTokens},
              error = NULL, completed_at = now() AT TIME ZONE 'UTC'
          WHERE id = ${claim.id} AND status = 'running'
            AND created_at = ${claim.createdAt}::timestamptz AT TIME ZONE 'UTC'
        `;
        if (updated === 0) {
          return false;
        }
        await tx.$executeRaw`
          DELETE FROM user_content.profile_reading_items
          WHERE reading_id = ${claim.id}
        `;
        await tx.$executeRaw`
          INSERT INTO user_content.profile_reading_items
            (id, reading_id, idx, kind, text, evidence, embedding)
          SELECT gen_random_uuid()::text, ${claim.id}, i.idx, i.kind, i.text,
                 NULLIF(i.evidence, ''), i.embedding::vector
          FROM unnest(
            ${drafts.map((_draft, index) => index)}::int[],
            ${drafts.map((draft) => draft.kind)}::text[],
            ${drafts.map((draft) => draft.text)}::text[],
            ${drafts.map((draft) => draft.evidence ?? '')}::text[],
            ${embeddings.map(vectorToText)}::text[]
          ) AS i(idx, kind, text, evidence, embedding)
        `;
        // The user's earlier done and failed readings go (their items by
        // cascade): this one is now the newest done reading. A claim still
        // running is left alone.
        await tx.$executeRaw`
          DELETE FROM user_content.profile_readings
          WHERE auth0_user_id = ${userId}
            AND id <> ${claim.id}
            AND status IN ('done', 'failed')
            AND created_at < ${claim.createdAt}::timestamptz AT TIME ZONE 'UTC'
        `;
        return true;
      },
      { timeout: 30_000 },
    );
  }

  /**
   * Marks a claimed reading failed, while the claim still holds. `model` is
   * '' when it failed before the chat model was built.
   */
  private async fail(
    claim: Claim,
    model: string,
    message: string,
    usage: TokenUsage | null,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        UPDATE user_content.profile_readings
        SET status = 'failed', model = ${model}, error = ${message},
            attempts = attempts + 1,
            input_tokens = ${usage?.promptTokens ?? null},
            output_tokens = ${usage?.completionTokens ?? null},
            completed_at = now() AT TIME ZONE 'UTC'
        WHERE id = ${claim.id} AND status = 'running'
          AND created_at = ${claim.createdAt}::timestamptz AT TIME ZONE 'UTC'
      `;
    } catch (error) {
      this.logger.error(
        `Profile reading ${claim.id} could not be marked failed: ${failureMessage(error)}`,
      );
    }
  }
}
