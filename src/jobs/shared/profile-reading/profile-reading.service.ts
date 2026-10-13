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

/** Output cap of the reading call; a reading takes about 3.2k tokens. */
const PROFILE_READING_MAX_TOKENS = 12_000;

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

/**
 * The reading fingerprint: `sha256` of the sorted ids of the user's ACTIVE
 * profile versions of every section, first 32 hex chars. Unlike
 * `ProfileFingerprintService` (SKILLS and EXPERIENCE only, for today's
 * scorer), every section counts, since the reading reads them all.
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
 * with it. Readings run in the background only: {@link current} never waits
 * for one.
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
  ): Promise<(CurrentReading & { items: ReadingItem[] }) | null> {
    const found = await this.prisma.$transaction(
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
    if (!found?.fresh) {
      void this.ensureFresh(userId);
    }
    return found;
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
      select: { id: true, reading: true },
    });
    const freshReading = fresh && this.usable(fresh, true);
    if (freshReading) {
      return freshReading;
    }

    const stale = await client.profileReading.findFirst({
      where: { auth0_user_id: userId, status: 'done' },
      orderBy: { created_at: 'desc' },
      select: { id: true, reading: true },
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
   */
  async ensureFresh(userId: string): Promise<void> {
    try {
      await this.refresh(userId);
    } catch (error) {
      this.logger.error(
        `Profile reading for user ${userId} could not start: ${failureMessage(error)}`,
      );
    }
  }

  /** A stored reading, re-validated; null (logged) when it is unusable. */
  private usable(
    row: { id: string; reading: Prisma.JsonValue },
    fresh: boolean,
  ): CurrentReading | null {
    const parsed = ProfileReadingSchema.safeParse(row.reading);
    if (!parsed.success) {
      this.logger.warn(`Profile reading ${row.id} is unusable; ignoring it`);
      return null;
    }
    return { id: row.id, reading: parsed.data, fresh };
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
  private refresh(userId: string): Promise<void> {
    return this.readingSlot.run('normal', () => this.readInSlot(userId));
  }

  private async readInSlot(userId: string): Promise<void> {
    const versionIds = await this.activeVersionIds(userId);
    if (versionIds.length === 0) {
      return;
    }
    const claim = await this.claim(userId, readingFingerprint(versionIds));
    if (!claim) {
      return;
    }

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
    } catch (error) {
      const message = failureMessage(error);
      await this.fail(claim, modelName, message, usage);
      this.logger.error(`Profile reading ${claim.id} failed: ${message}`);
    }
  }

  /**
   * Claims the reading of (user, fingerprint) for this process, or returns
   * null when it is read, being read, given up or rate limited (see
   * {@link ensureFresh}). The model is not known yet: `model` is set when
   * the reading is stored or fails.
   */
  private claim(userId: string, fingerprint: string): Promise<Claim | null> {
    return this.prisma.$transaction(async (tx) => {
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
      if (
        existing &&
        (existing.status === 'done' ||
          (existing.status === 'running' && !existing.lapsed) ||
          (existing.status === 'failed' &&
            existing.attempts >= MAX_READING_ATTEMPTS))
      ) {
        return null;
      }

      const [recent] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM user_content.profile_readings
        WHERE auth0_user_id = ${userId}
          AND created_at > (now() AT TIME ZONE 'UTC') - interval '10 minutes'
        LIMIT 1
      `;
      if (recent) {
        return null;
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
      return rows[0] ? { id: rows[0].id, createdAt: rows[0].created_at } : null;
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
    const response = await this.extractor.runQualityModelCall('normal', () =>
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
