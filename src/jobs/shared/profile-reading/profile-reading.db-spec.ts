/**
 * Real-database checks of jobs scoring v3, phase 1: what mocks cannot
 * prove (the reading claim and rate limit across instances, the guarded
 * writes, the score a real match run writes from the reading it waited for,
 * and the cascades of an account deletion).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   PROFILE_READING_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/profile-reading --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users, its own provider
 * source and phrases carrying its run token, and is deleted afterwards. No
 * model is called: the chat model and the embeddings are stubs.
 */
import { randomUUID } from 'crypto';
import {
  CreatorType,
  type Prisma,
  PrismaClient,
  ProfileItemStatus,
  SectionType,
} from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import type { LoggerService } from '../../../logger/logger.service';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileChunkGeneratorService } from '../../../profile-data/services/profile-chunk-generator.service';
import type { ProfileEmbeddingService } from '../../../profile-data/services/profile-embedding.service';
import { ProfileFingerprintService } from '../../dashboard/core/profile-fingerprint.service';
import type { JobsBillingService } from '../../dashboard/jobs-billing.service';
import type { JobsUserStateService } from '../../dashboard/jobs-user-state.service';
import type { MatchPricingService } from '../../dashboard/runs/match-pricing.service';
import type { MatchRunSettlementService } from '../../dashboard/runs/match-run-settlement.service';
import { MatchRunWorker } from '../../dashboard/runs/match-run.worker';
import { RunResultsWriter } from '../../dashboard/runs/run-results.writer';
import type { JobCacheService } from '../cache/job-cache.service';
import { ExchangeRatesService } from '../currency/exchange-rates.service';
import {
  type RequirementExtraction,
  RequirementExtractorService,
} from '../extraction/requirement-extractor.service';
import { MatchingService } from '../matching/matching.service';
import { PhraseEmbeddingService } from '../matching/phrase-embedding.service';
import { ScoreV3Service } from '../matching/score-v3.service';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
  type MatchV3Score,
} from '../matching/score-v3.util';
import { scoreOutdatedReason } from '../../dashboard/feed/feed-query.builder';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { SkillMatcherService } from '../matching/skill-matcher.service';
import { JobPostingsService } from '../postings/job-postings.service';
import type { BillingService } from '../../../billing/billing.service';
import { UsersService } from '../../../users/users.service';
import type { WelcomeBonusService } from '../../../users/welcome-bonus.service';
import { PROFILE_READING_PROMPT_VERSION } from './profile-reading.prompt';
import {
  ProfileReadingService,
  readingFingerprint,
} from './profile-reading.service';

const DB_URL = process.env.PROFILE_READING_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set PROFILE_READING_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

jest.setTimeout(60_000);

const RUN = randomUUID().slice(0, 8);
const SOURCE = `reading-test-${RUN}`;
const USER_PREFIX = 'profile-reading-test|';

/** A 1024-dimension vector with `1` on the given axis. */
const axis = (index: number): number[] => {
  const vector = new Array<number>(1024).fill(0);
  vector[index % 1024] = 1;
  return vector;
};

/**
 * Stub embeddings: a text mentioning TypeScript lies on axis 1, one
 * mentioning Kubernetes on axis 2, anything else on its own axis.
 */
const embed = (text: string): number[] =>
  /typescript/i.test(text)
    ? axis(1)
    : /kubernetes/i.test(text)
      ? axis(2)
      : axis(10 + (text.length % 1000));

const prisma = new PrismaClient({
  datasources: { db: { url: DB_URL } },
}) as unknown as PrismaService;
const logger = {
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  setContext: jest.fn(),
} as unknown as LoggerService;

const READING_REPLY = {
  skills: [
    {
      name: 'TypeScript',
      aliases: ['TS'],
      evidence: 'Built the billing API in TypeScript.',
      source: 'work',
      inferred: false,
    },
  ],
  industries: ['Fintech'],
  roleStrengths: { backend: 90, fullstack: 60 },
  seniority: 'mid',
  professionalYears: 2,
  statedYears: 3,
  yearsNote: 'One job.',
};

/** The reading model and embeddings, shared by every reader instance. */
const readingInvoke = jest.fn();
const embeddingProxy = {
  getChatModel: jest.fn(() => ({
    invoke: readingInvoke,
    model: 'quality-model',
  })),
  generateEmbeddings: jest.fn((texts: string[]) =>
    Promise.resolve(texts.map(embed)),
  ),
};

/** One reader, as one app instance would have it. */
const newReader = (client: PrismaService = prisma) =>
  new ProfileReadingService(
    client,
    embeddingProxy as unknown as LlmProxyService,
    new RequirementExtractorService(
      embeddingProxy as unknown as LlmProxyService,
      {} as JobCacheService,
      logger,
    ),
    new ProfileChunkGeneratorService(logger),
    logger,
  );

/** Resolves once `condition` holds, checking every 25 ms (10 s at most). */
async function waitUntil(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Condition not met in time');
}

/** How many items a reading still has stored. */
async function itemsOf(readingId: string): Promise<number> {
  const [{ count }] = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*) AS count FROM user_content.profile_reading_items
    WHERE reading_id = ${readingId}
  `;
  return Number(count);
}

const users: string[] = [];

async function newUser(): Promise<string> {
  const userId = `${USER_PREFIX}${randomUUID()}`;
  await prisma.appUser.create({
    data: {
      auth0_user_id: userId,
      email: `${randomUUID()}@profile-reading-test.local`,
    },
  });
  users.push(userId);
  return userId;
}

async function addItem(
  userId: string,
  sectionType: SectionType,
  data: Prisma.InputJsonValue,
): Promise<string> {
  const created = await prisma.profileItemVersion.create({
    data: {
      auth0_user_id: userId,
      canonical_id: randomUUID(),
      section_type: sectionType,
      version: 1,
      status: ProfileItemStatus.ACTIVE,
      created_by: CreatorType.USER,
      data,
    },
  });
  return created.id;
}

/** A user with a SKILLS, an EXPERIENCE and an ABOUT_ME item. */
async function userWithProfile(): Promise<string> {
  const userId = await newUser();
  await addItem(userId, SectionType.SKILLS, { skill_name: 'TypeScript' });
  await addItem(userId, SectionType.EXPERIENCE, {
    job_title: 'Backend Engineer',
    company_name: 'Acme',
    start_date: '2024-01',
    end_date: '2025-07',
    description: 'Built the billing API in TypeScript.',
    highlights: ['Cut invoice time by half'],
  });
  await addItem(userId, SectionType.ABOUT_ME, {
    name: 'Ada',
    description: '3+ years building APIs.',
  });
  return userId;
}

function readings(userId: string) {
  return prisma.profileReading.findMany({
    where: { auth0_user_id: userId },
    orderBy: { created_at: 'asc' },
  });
}

/** Moves every reading of the user out of the 10 minute window. */
function backdate(userId: string, minutes = 11) {
  return prisma.$executeRaw`
    UPDATE user_content.profile_readings
    SET created_at = created_at - make_interval(mins => ${minutes}::int)
    WHERE auth0_user_id = ${userId}
  `;
}

const replyWith = (content: string) => ({
  content,
  usage_metadata: { input_tokens: 3300, output_tokens: 3200 },
});

beforeEach(() => {
  readingInvoke.mockReset();
  readingInvoke.mockResolvedValue(replyWith(JSON.stringify(READING_REPLY)));
  embeddingProxy.generateEmbeddings.mockClear();
});

afterAll(async () => {
  await prisma.appUser.deleteMany({ where: { auth0_user_id: { in: users } } });
  await prisma.jobPosting.deleteMany({ where: { source: SOURCE } });
  await prisma.$executeRaw`
    DELETE FROM user_content.phrase_embeddings
    WHERE phrase LIKE ${`%${RUN}%`}
  `;
  await prisma.$disconnect();
});

describe('profile readings on a real database (5899)', () => {
  it('two instances reading the same profile at once make one model call', async () => {
    const userId = await userWithProfile();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    readingInvoke.mockImplementation(async () => {
      await gate;
      return replyWith(JSON.stringify(READING_REPLY));
    });

    const first = newReader();
    const second = newReader();
    const both = Promise.all([
      first.ensureFresh(userId),
      second.ensureFresh(userId),
      first.ensureFresh(userId),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await both;

    expect(readingInvoke).toHaveBeenCalledTimes(1);
    const rows = await readings(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'done',
      prompt_version: PROFILE_READING_PROMPT_VERSION,
      model: 'quality-model',
      input_tokens: 3300,
      output_tokens: 3200,
      error: null,
    });
    expect(rows[0].completed_at).not.toBeNull();

    const read = await second.loadWithItems(userId);
    expect(read).toMatchObject({ id: rows[0].id, fresh: true });
    expect(read?.reading.statedYears).toBe(3);
    const items = read!.items;
    expect(items.map(({ kind, text }) => ({ kind, text }))).toEqual([
      {
        kind: 'skill',
        text: 'TypeScript (TS): Built the billing API in TypeScript.',
      },
      { kind: 'industry', text: 'Fintech' },
      // Items in section order (ABOUT_ME first), as the prompt reads them.
      { kind: 'narrative', text: '3+ years building APIs.' },
      { kind: 'narrative', text: 'Backend Engineer at Acme' },
      { kind: 'narrative', text: 'Built the billing API in TypeScript.' },
      { kind: 'narrative', text: 'Cut invoice time by half' },
    ]);
    expect(items[0].evidence).toBe('Built the billing API in TypeScript.');
    expect(items[1].evidence).toBeNull();
    expect(items[0].embedding).toEqual(axis(1));
  });

  it('two instances claiming different fingerprints at once make one model call', async () => {
    const userId = await userWithProfile();
    // Each instance's client holds its transactions until the gate opens,
    // so both claims start together. Inside, each claim waits after its
    // rate-limit check for the other one to get there too (300 ms at
    // most): without the advisory lock both would then insert their claim
    // and both would call the model; with it the second claim only starts
    // once the first committed, and finds it.
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let waiting = 0;
    let checked = 0;
    const barrier = async () => {
      checked++;
      for (let tick = 0; tick < 30 && checked < 2; tick++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    type RawClient = Pick<PrismaService, '$queryRaw' | '$executeRaw'>;
    /** The raw query methods of a client, called on that client. */
    const raw = (client: RawClient): RawClient => ({
      $queryRaw: ((strings: TemplateStringsArray, ...values: unknown[]) =>
        client.$queryRaw(strings, ...values)) as RawClient['$queryRaw'],
      $executeRaw: ((strings: TemplateStringsArray, ...values: unknown[]) =>
        client.$executeRaw(strings, ...values)) as RawClient['$executeRaw'],
    });
    const holdAfterRateLimit = (tx: RawClient): RawClient => ({
      $executeRaw: raw(tx).$executeRaw,
      $queryRaw: (async (
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => {
        const rows: unknown = await tx.$queryRaw(strings, ...values);
        if (strings.join('?').includes('LIMIT 1')) {
          await barrier();
        }
        return rows;
      }) as RawClient['$queryRaw'],
    });
    const gated = {
      profileItemVersion: prisma.profileItemVersion,
      profileReading: prisma.profileReading,
      ...raw(prisma),
      $transaction: async (
        fn: (tx: RawClient) => Promise<unknown>,
        options?: { timeout?: number },
      ): Promise<unknown> => {
        waiting++;
        await gate;
        return prisma.$transaction((tx) => fn(holdAfterRateLimit(tx)), options);
      },
    } as unknown as PrismaService;
    const until = async (condition: () => boolean) => {
      for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(condition()).toBe(true);
    };

    const first = newReader(gated).ensureFresh(userId);
    await until(() => waiting === 1);
    // The profile changes between the two calls: another fingerprint.
    await addItem(userId, SectionType.SKILLS, { skill_name: 'Go' });
    const second = newReader(gated).ensureFresh(userId);
    await until(() => waiting === 2);
    open();
    await Promise.all([first, second]);

    expect(readingInvoke).toHaveBeenCalledTimes(1);
    const rows = await readings(userId);
    expect(rows.map((row) => row.status)).toEqual(['done']);
  });

  it('starts at most one reading per user per 10 minutes, then reads the change', async () => {
    const userId = await userWithProfile();
    const reader = newReader();
    await reader.ensureFresh(userId);
    const [first] = await readings(userId);
    await addItem(userId, SectionType.SKILLS, { skill_name: 'Go' });

    await reader.ensureFresh(userId);
    expect(readingInvoke).toHaveBeenCalledTimes(1);
    // The change is not read yet: the first reading is served as stale.
    await expect(reader.loadWithItems(userId)).resolves.toMatchObject({
      fresh: false,
    });

    await backdate(userId);
    await reader.ensureFresh(userId);

    expect(readingInvoke).toHaveBeenCalledTimes(2);
    // Only the newest done reading is kept; the first one and its items go.
    const rows = await readings(userId);
    expect(rows.map((row) => row.status)).toEqual(['done']);
    expect(rows[0].id).not.toBe(first.id);
    expect(await itemsOf(first.id)).toBe(0);
    await expect(reader.loadWithItems(userId)).resolves.toMatchObject({
      id: rows[0].id,
      fresh: true,
    });
  });

  it('gives up a profile after 3 failed attempts, until it changes', async () => {
    const userId = await userWithProfile();
    const reader = newReader();
    readingInvoke.mockResolvedValue(replyWith('not a reading'));

    for (let attempt = 1; attempt <= 4; attempt++) {
      await reader.ensureFresh(userId);
      await backdate(userId);
    }

    expect(readingInvoke).toHaveBeenCalledTimes(3);
    const [given] = await readings(userId);
    expect(given).toMatchObject({ status: 'failed', attempts: 3 });

    // A changed profile is read again, and its success removes the failed row.
    readingInvoke.mockResolvedValue(replyWith(JSON.stringify(READING_REPLY)));
    await addItem(userId, SectionType.SKILLS, { skill_name: 'Go' });
    await reader.ensureFresh(userId);

    expect(readingInvoke).toHaveBeenCalledTimes(4);
    const rows = await readings(userId);
    expect(rows.map(({ status, attempts }) => ({ status, attempts }))).toEqual([
      { status: 'done', attempts: 0 },
    ]);
  });

  it('a failed reading keeps the last good one in use', async () => {
    const userId = await userWithProfile();
    const reader = newReader();
    await reader.ensureFresh(userId);
    const [good] = await readings(userId);
    await addItem(userId, SectionType.SKILLS, { skill_name: 'Go' });
    await backdate(userId);
    readingInvoke.mockResolvedValue(replyWith('I cannot read Acme today.'));

    await reader.ensureFresh(userId);

    const rows = await readings(userId);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      status: 'failed',
      attempts: 1,
      error: 'The reply is not a JSON object',
      reading: null,
      input_tokens: 3300,
    });
    await expect(reader.loadWithItems(userId)).resolves.toMatchObject({
      id: good.id,
      fresh: false,
    });
    // It is retried only after the window.
    await reader.ensureFresh(userId);
    expect(readingInvoke).toHaveBeenCalledTimes(2);
  });

  it('a wait without a claim uses the reading another instance makes, and never asks for one itself', async () => {
    const userId = await userWithProfile();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    readingInvoke.mockImplementation(async () => {
      await gate;
      return replyWith(JSON.stringify(READING_REPLY));
    });
    // Another instance claims the reading and is calling the model.
    const other = newReader().ensureFresh(userId);
    await waitUntil(async () => (await readings(userId)).length === 1);

    const waiter = newReader();
    const asks = jest.spyOn(waiter, 'ensureFresh');
    await expect(waiter.readingEstimate(userId)).resolves.toMatchObject({
      underWay: true,
    });
    const wait = waiter.awaitFreshWithItems(
      userId,
      ['skill'],
      Date.now() + 20_000,
      undefined,
      { claim: false },
    );
    release();
    await other;
    const result = await wait;

    expect(result).toMatchObject({ outcome: 'polled', usage: null });
    expect(result.reading).toMatchObject({ fresh: true });
    expect(asks).not.toHaveBeenCalled();
    expect(readingInvoke).toHaveBeenCalledTimes(1);
  });

  it('takes over a running claim older than 10 minutes, in place, without counting a failure', async () => {
    const userId = await userWithProfile();
    const reader = newReader();
    // A crashed instance's claim of the current profile.
    const versions = await prisma.profileItemVersion.findMany({
      where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      select: { id: true },
    });
    const fingerprint = readingFingerprint(versions.map((row) => row.id));
    const [claim] = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO user_content.profile_readings
        (id, auth0_user_id, fingerprint, prompt_version, model, status, created_at)
      VALUES (gen_random_uuid()::text, ${userId}, ${fingerprint},
              ${PROFILE_READING_PROMPT_VERSION}, '', 'running',
              now() AT TIME ZONE 'UTC')
      RETURNING id
    `;
    await reader.ensureFresh(userId);
    expect(readingInvoke).not.toHaveBeenCalled();

    await backdate(userId);
    await reader.ensureFresh(userId);

    const rows = await readings(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: claim.id,
      status: 'done',
      attempts: 0,
    });
    expect(readingInvoke).toHaveBeenCalledTimes(1);
  });

  it('a reading waiting for its turn past the 10 minutes holds no claim: one model call per user', async () => {
    const first = await userWithProfile();
    const second = await userWithProfile();
    const firstMarker = `first-${RUN}`;
    const secondMarker = `second-${RUN}`;
    await addItem(first, SectionType.SKILLS, { skill_name: firstMarker });
    await addItem(second, SectionType.SKILLS, { skill_name: secondMarker });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = { first: 0, second: 0 };
    readingInvoke.mockImplementation(
      async (messages: Array<{ content: unknown }>) => {
        const profile = String(messages[1].content);
        if (profile.includes(firstMarker)) {
          calls.first++;
          await gate;
        }
        if (profile.includes(secondMarker)) {
          calls.second++;
        }
        return replyWith(JSON.stringify(READING_REPLY));
      },
    );
    const reader = newReader();

    // The first user's reading is in its model call; the second waits.
    const firstReading = reader.ensureFresh(first);
    for (let tick = 0; tick < 200 && calls.first === 0; tick++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const queued = reader.ensureFresh(second);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await readings(second)).toEqual([]);

    // More than 10 minutes pass (a claim the second user held would have
    // lapsed); another instance reads the second user.
    await backdate(second);
    await newReader().ensureFresh(second);
    expect(calls.second).toBe(1);

    release();
    await Promise.all([firstReading, queued]);

    // The queued reading found the second user read and called nothing.
    expect(calls).toEqual({ first: 1, second: 1 });
    for (const userId of [first, second]) {
      expect(
        (await readings(userId)).map(({ status, attempts }) => ({
          status,
          attempts,
        })),
      ).toEqual([{ status: 'done', attempts: 0 }]);
    }
  });

  describe('scores of a match run', () => {
    const MUST = ['TypeScript', `Kubernetes ${RUN}`, `Elixir ${RUN}`];
    const requirements = {
      mustHaveSkills: MUST,
      niceToHaveSkills: [`Go ${RUN}`],
      minYearsExperience: 2,
      seniorityLevel: 'mid' as const,
      domain: 'Fintech',
      roleCategory: 'backend',
      confidence: 0.9,
      extractedAt: new Date(),
      modelUsed: 'quality-model',
    };
    /** The tokens of the stubbed reading call (`replyWith`). */
    const READING_USAGE: TokenUsage = {
      model: 'quality-model',
      promptTokens: 3300,
      completionTokens: 3200,
    };

    function buildWorker() {
      const extractor = {
        extractRequirementsWithUsage: jest.fn(
          (): Promise<RequirementExtraction> =>
            Promise.resolve({
              requirements: {
                id: 'cache-1',
                jobHash: 'hash',
                requirements,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
              usage: null,
              fallback: false,
              fromCache: true,
            }),
        ),
      };
      const phrases = new PhraseEmbeddingService(
        prisma,
        embeddingProxy as unknown as LlmProxyService,
      );
      const matching = new MatchingService(
        new ProfileVersionService(
          prisma,
          logger,
          {} as ProfileEmbeddingService,
        ),
        extractor as unknown as RequirementExtractorService,
        logger,
        new ScoreV3Service(newReader(), phrases, new SkillMatcherService()),
      );
      return new MatchRunWorker(
        prisma,
        matching,
        new JobPostingsService(
          prisma,
          logger,
          new ExchangeRatesService(prisma, logger),
        ),
        new ProfileFingerprintService(prisma),
        new RunResultsWriter(),
        {
          chargeOnce: jest.fn(),
          settleEnded: jest.fn(),
        } as unknown as MatchRunSettlementService,
        {} as MatchPricingService,
        {} as JobsBillingService,
        {} as JobsUserStateService,
        logger,
      );
    }

    async function postingWithState(userId: string): Promise<string> {
      const externalId = randomUUID();
      const posting = await prisma.jobPosting.create({
        data: {
          source: SOURCE,
          external_id: externalId,
          title: 'Backend Engineer',
          company: 'Quillberry',
          description:
            'Build the payments platform in TypeScript on Kubernetes, with a small team that owns its services end to end.',
          content_hash: `hash-${externalId}`,
        },
      });
      await prisma.userJobState.create({
        data: { auth0_user_id: userId, posting_id: posting.id },
      });
      return posting.id;
    }

    async function runMatch(
      userId: string,
      postingIds: string[],
      origin: 'manual' | 'refresh' = 'manual',
    ) {
      const run = await prisma.jobMatchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'running',
          origin,
          ...(origin === 'refresh'
            ? {
                selection: { kind: 'outdated', reasons: ['profile', 'scorer'] },
              }
            : {}),
          free: true,
          posting_ids: postingIds,
          total: postingIds.length,
          lease_expires_at: new Date(Date.now() + 60_000),
          started_at: new Date(),
        },
      });
      await buildWorker().execute(run);
      return prisma.jobMatchRun.findUniqueOrThrow({ where: { id: run.id } });
    }

    const stateOf = (userId: string, postingId: string) =>
      prisma.userJobState.findUniqueOrThrow({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: userId,
            posting_id: postingId,
          },
        },
        include: { posting: true },
      });

    /** Why the stored score is outdated now, as the feed says it. */
    const outdatedReasonOf = async (userId: string, postingId: string) =>
      scoreOutdatedReason(await stateOf(userId, postingId), {
        fingerprint: await new ProfileFingerprintService(prisma).compute(
          userId,
        ),
        hasReading:
          (await prisma.profileReading.count({
            where: { auth0_user_id: userId, status: 'done' },
          })) > 0,
      });

    it('writes the score of the current reading, with its id, the scorer version and its fingerprint', async () => {
      const userId = await userWithProfile();
      const postingId = await postingWithState(userId);
      await newReader().ensureFresh(userId);
      const [reading] = await readings(userId);
      embeddingProxy.generateEmbeddings.mockClear();

      const run = await runMatch(userId, [postingId]);

      expect(run.status).toBe('completed');
      // A fresh reading: no reading call, and cached requirements: no call.
      expect(run.usage).toEqual([]);
      expect(readingInvoke).toHaveBeenCalledTimes(1);
      const state = await stateOf(userId, postingId);
      const score = state.match_score as unknown as MatchV3Score;
      expect(state).toMatchObject({
        match_overall: Math.round(score.overall),
        match_reading_id: reading.id,
        match_scorer_version: MATCH_SCORER_VERSION,
        match_profile_fingerprint: reading.fingerprint,
      });
      expect(reading.fingerprint).toBe(
        await new ProfileFingerprintService(prisma).compute(userId),
      );
      expect(score).toMatchObject({
        version: MATCH_SCORE_VERSION,
        readingId: reading.id,
        threshold: 0.4,
        experience: {
          years: 3,
          statedYears: 3,
          minYears: 2,
          level: 'mid',
          jobLevel: 'mid',
        },
        role: { category: 'backend', strength: 90, levelFit: 100 },
        summary: `You meet 1 of 3 must-have requirements (missing ${MUST[1]}, ${MUST[2]}); experience fits.`,
        basedOnSkillsOnly: false,
      });
      expect(
        score.requirements.map(({ text, verdict, via }) => [
          text,
          verdict,
          via,
        ]),
      ).toEqual([
        ['TypeScript', 'met', 'exact'],
        [MUST[1], 'missing', null],
        [MUST[2], 'missing', null],
        [`Go ${RUN}`, 'missing', null],
      ]);
      expect(await outdatedReasonOf(userId, postingId)).toBeNull();
      // The requirement phrases were embedded once, as queries, and cached.
      expect(embeddingProxy.generateEmbeddings).toHaveBeenCalledWith(
        [MUST[1], MUST[2], `Go ${RUN}`],
        'search_query',
      );
      const cached = await prisma.$queryRaw<Array<{ phrase: string }>>`
        SELECT phrase FROM user_content.phrase_embeddings
        WHERE phrase LIKE ${`%${RUN}%`} AND input_type = 'search_query'
        ORDER BY phrase
      `;
      expect(cached.map((row) => row.phrase)).toEqual(
        [MUST[1], MUST[2], `Go ${RUN}`].sort(),
      );

      embeddingProxy.generateEmbeddings.mockClear();
      await runMatch(userId, [postingId]);
      expect(embeddingProxy.generateEmbeddings).not.toHaveBeenCalled();
    });

    it('a first run with no reading waits for one and writes the score from it in that run, with one model call charged through the run', async () => {
      const userId = await userWithProfile();
      const postingId = await postingWithState(userId);

      const run = await runMatch(userId, [postingId]);

      expect(run.status).toBe('completed');
      expect(readingInvoke).toHaveBeenCalledTimes(1);
      expect(run.usage).toEqual([READING_USAGE]);
      expect(run).toMatchObject({
        prompt_tokens: READING_USAGE.promptTokens,
        completion_tokens: READING_USAGE.completionTokens,
      });
      const [reading] = await readings(userId);
      expect(reading.status).toBe('done');
      const state = await stateOf(userId, postingId);
      expect(state.match_overall).not.toBeNull();
      expect(state.match_reading_id).toBe(reading.id);
      expect(
        (state.match_score as unknown as MatchV3Score).basedOnSkillsOnly,
      ).toBe(false);
      expect(await outdatedReasonOf(userId, postingId)).toBeNull();
    });

    it('after a profile change the score is outdated for the profile, and one refresh run refreshes it with one model call', async () => {
      const userId = await userWithProfile();
      const postingId = await postingWithState(userId);
      await runMatch(userId, [postingId]);
      const [first] = await readings(userId);
      // Past the 10 minute rate limit, the profile changes.
      await backdate(userId);
      await addItem(userId, SectionType.SKILLS, { skill_name: 'Go' });

      expect(await outdatedReasonOf(userId, postingId)).toBe('profile');
      readingInvoke.mockClear();

      const run = await runMatch(userId, [postingId], 'refresh');

      expect(run).toMatchObject({ status: 'completed', scored: 1 });
      expect(readingInvoke).toHaveBeenCalledTimes(1);
      expect(run.usage).toEqual([READING_USAGE]);
      const rows = await readings(userId);
      expect(rows).toHaveLength(1);
      expect(rows[0].id).not.toBe(first.id);
      const state = await stateOf(userId, postingId);
      expect(state.match_reading_id).toBe(rows[0].id);
      expect((state.match_score as unknown as MatchV3Score).readingId).toBe(
        rows[0].id,
      );
      expect(await outdatedReasonOf(userId, postingId)).toBeNull();
    });

    it('scores from the Skills section when the reading fails, charging the failed call, and is outdated once a reading exists', async () => {
      const userId = await userWithProfile();
      const postingId = await postingWithState(userId);
      readingInvoke.mockResolvedValue(replyWith('Not JSON at all.'));

      const run = await runMatch(userId, [postingId]);

      expect(run.status).toBe('completed');
      expect(run.usage).toEqual([READING_USAGE]);
      const state = await stateOf(userId, postingId);
      const score = state.match_score as unknown as MatchV3Score;
      expect(state).toMatchObject({
        match_reading_id: null,
        match_scorer_version: MATCH_SCORER_VERSION,
        match_profile_fingerprint: await new ProfileFingerprintService(
          prisma,
        ).compute(userId),
      });
      expect(score).toMatchObject({ readingId: null, basedOnSkillsOnly: true });
      // The listed skill is met by name, with the Skills section as evidence.
      expect(score.requirements[0]).toMatchObject({
        text: 'TypeScript',
        verdict: 'met',
        via: 'exact',
        evidence: 'Listed in your Skills section',
      });
      expect(await outdatedReasonOf(userId, postingId)).toBeNull();

      // A later reading succeeds: the fallback score is outdated.
      readingInvoke.mockResolvedValue(replyWith(JSON.stringify(READING_REPLY)));
      await backdate(userId);
      await newReader().ensureFresh(userId);
      expect(await outdatedReasonOf(userId, postingId)).toBe('profile');
    });
  });

  it('the GDPR export carries the newest done reading and its items, without vectors', async () => {
    const userId = await userWithProfile();
    await newReader().ensureFresh(userId);
    const [reading] = await readings(userId);
    const usersService = new UsersService(
      prisma,
      logger,
      {} as BillingService,
      {} as WelcomeBonusService,
    );

    const exported = await usersService.exportUserData(userId);

    const jobs = exported.jobs as { profileReading: Record<string, unknown> };
    const narrative = (text: string) => ({
      kind: 'narrative',
      text,
      evidence: null,
    });
    expect(jobs.profileReading).toEqual({
      reading: reading.reading,
      model: 'quality-model',
      prompt_version: PROFILE_READING_PROMPT_VERSION,
      created_at: reading.created_at,
      items: [
        {
          kind: 'skill',
          text: 'TypeScript (TS): Built the billing API in TypeScript.',
          evidence: 'Built the billing API in TypeScript.',
        },
        { kind: 'industry', text: 'Fintech', evidence: null },
        narrative('3+ years building APIs.'),
        narrative('Backend Engineer at Acme'),
        narrative('Built the billing API in TypeScript.'),
        narrative('Cut invoice time by half'),
      ],
    });
    expect(JSON.stringify(jobs.profileReading)).not.toContain('embedding');
  });

  it('deleting the account removes its readings, their items and its scores', async () => {
    const userId = await userWithProfile();
    await newReader().ensureFresh(userId);
    const [reading] = await readings(userId);
    const posting = await prisma.jobPosting.create({
      data: {
        source: SOURCE,
        external_id: randomUUID(),
        title: 'Engineer',
        company: 'Acme',
        description: 'Build things.',
        content_hash: randomUUID(),
      },
    });
    await prisma.userJobState.create({
      data: {
        auth0_user_id: userId,
        posting_id: posting.id,
        match_overall: 70,
        match_score: { version: MATCH_SCORE_VERSION },
        match_reading_id: reading.id,
        match_scorer_version: MATCH_SCORER_VERSION,
        match_scored_at: new Date(),
      },
    });
    const itemCount = () => prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS count FROM user_content.profile_reading_items
      WHERE reading_id = ${reading.id}
    `;
    expect(Number((await itemCount())[0].count)).toBeGreaterThan(0);

    await prisma.appUser.delete({ where: { auth0_user_id: userId } });

    expect(await readings(userId)).toEqual([]);
    expect(Number((await itemCount())[0].count)).toBe(0);
    expect(
      await prisma.userJobState.count({ where: { auth0_user_id: userId } }),
    ).toBe(0);
  });
});
