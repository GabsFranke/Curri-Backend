import { ProfileItemStatus, SectionType } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import type { LoggerService } from '../../../logger/logger.service';
import { ProfileChunkGeneratorService } from '../../../profile-data/services/profile-chunk-generator.service';
import type { RequirementExtractorService } from '../extraction/requirement-extractor.service';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import {
  buildProfileReadingInput,
  PROFILE_READING_PROMPT_VERSION,
  PROFILE_READING_SYSTEM_PROMPT,
} from './profile-reading.prompt';
import {
  ProfileReadingService,
  READING_POLL_MS,
  type ReadingAttempt,
  type ReadingResult,
  type ReadingWithItems,
  PROFILE_READING_MAX_TOKENS,
  readingCompletionTokens,
  readingFingerprint,
} from './profile-reading.service';

const USER = 'auth0|reader';
const CLAIMED_AT = new Date('2026-10-13T10:00:00.000Z');
const SECRET = 'Quillberry Payments';

/** The tokens of a reading call. */
const READ_USAGE: TokenUsage = {
  promptTokens: 3300,
  completionTokens: 3200,
  model: 'quality-model',
};

const ITEMS = [
  {
    id: 'v-about',
    section_type: SectionType.ABOUT_ME,
    data: { name: 'Ada', description: '3+ years building APIs' },
  },
  {
    id: 'v-exp',
    section_type: SectionType.EXPERIENCE,
    data: {
      job_title: 'Backend Engineer',
      company_name: SECRET,
      description: 'Built the billing API in TypeScript.',
      highlights: ['Cut invoice time by half'],
    },
  },
  {
    id: 'v-proj',
    section_type: SectionType.PROJECTS,
    data: { project_name: 'Ledger', description: 'A double-entry ledger.' },
  },
  {
    id: 'v-skill',
    section_type: SectionType.SKILLS,
    data: { skill_name: 'TypeScript' },
  },
];

const REPLY = {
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
  roleStrengths: { backend: 90 },
  seniority: 'mid',
  professionalYears: 2,
  statedYears: 3,
  yearsNote: 'One job.',
};

/** The SQL text of a tagged-template raw call. */
const sqlOf = (call: unknown[]): string =>
  (call[0] as TemplateStringsArray).join('?');

describe('ProfileReadingService', () => {
  let prisma: {
    profileItemVersion: { findMany: jest.Mock };
    profileReading: { findFirst: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };
  let tx: { $queryRaw: jest.Mock; $executeRaw: jest.Mock };
  let invoke: jest.Mock;
  let llmProxy: { getChatModel: jest.Mock; generateEmbeddings: jest.Mock };
  let extractor: { runQualityModelCall: jest.Mock };
  let logger: Record<
    'log' | 'warn' | 'error' | 'debug' | 'setContext',
    jest.Mock
  >;
  let service: ProfileReadingService;
  /** What the claim queries find. */
  let existing:
    | { id: string; status: string; lapsed: boolean; attempts: number }
    | undefined;
  let recent: boolean;
  let conflict: boolean;

  /** The SQL texts the claim and store transactions ran, in order. */
  const txSql = () => [
    ...tx.$executeRaw.mock.calls.map(sqlOf),
    ...tx.$queryRaw.mock.calls.map(sqlOf),
  ];

  beforeEach(() => {
    existing = undefined;
    recent = false;
    conflict = false;
    tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn((strings: TemplateStringsArray) => {
        const sql = strings.join('?');
        if (sql.includes('AS lapsed')) {
          return Promise.resolve(existing ? [existing] : []);
        }
        if (sql.includes('LIMIT 1')) {
          return Promise.resolve(recent ? [{ id: 'recent' }] : []);
        }
        if (sql.includes('UPDATE')) {
          return Promise.resolve([
            { id: existing?.id ?? 'none', created_at: CLAIMED_AT },
          ]);
        }
        if (sql.includes('INSERT')) {
          return Promise.resolve(
            conflict ? [] : [{ id: 'reading-new', created_at: CLAIMED_AT }],
          );
        }
        return Promise.resolve([]);
      }),
    };
    prisma = {
      profileItemVersion: {
        findMany: jest.fn((args: { select: Record<string, boolean> }) =>
          Promise.resolve(
            args.select.data ? ITEMS : ITEMS.map(({ id }) => ({ id })),
          ),
        ),
      },
      profileReading: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((fn: (client: unknown) => Promise<unknown>) =>
        fn(tx),
      ),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    invoke = jest.fn().mockResolvedValue({
      content: JSON.stringify(REPLY),
      usage_metadata: { input_tokens: 3300, output_tokens: 3200 },
    });
    llmProxy = {
      getChatModel: jest.fn(() => ({ invoke, model: 'quality-model' })),
      generateEmbeddings: jest.fn((texts: string[]) =>
        Promise.resolve(texts.map(() => [1, 0, 0])),
      ),
    };
    extractor = {
      runQualityModelCall: jest.fn(
        (_priority: string, task: () => Promise<unknown>) => task(),
      ),
    };
    logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
      setContext: jest.fn(),
    };
    service = new ProfileReadingService(
      prisma as unknown as PrismaService,
      llmProxy as unknown as LlmProxyService,
      extractor as unknown as RequirementExtractorService,
      new ProfileChunkGeneratorService(logger as unknown as LoggerService),
      logger as unknown as LoggerService,
    );
  });

  describe('readingFingerprint', () => {
    it('is independent of order and changes with any version id', () => {
      expect(readingFingerprint(['b', 'a'])).toBe(
        readingFingerprint(['a', 'b']),
      );
      expect(readingFingerprint(['a', 'b'])).not.toBe(
        readingFingerprint(['a', 'c']),
      );
      expect(readingFingerprint(['a'])).toMatch(/^[0-9a-f]{32}$/);
    });

    it('covers the ACTIVE versions of every section', async () => {
      await service.current(USER);

      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, status: ProfileItemStatus.ACTIVE },
        select: { id: true },
      });
      expect(prisma.profileReading.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            fingerprint: readingFingerprint(ITEMS.map((item) => item.id)),
            prompt_version: PROFILE_READING_PROMPT_VERSION,
            status: 'done',
          },
        }),
      );
    });
  });

  describe('current', () => {
    const stored = {
      id: 'reading-1',
      fingerprint: 'fingerprint-1',
      reading: REPLY,
    };

    it('returns the reading of the current profile without starting another', async () => {
      prisma.profileReading.findFirst.mockResolvedValueOnce(stored);

      const current = await service.current(USER);

      expect(current).toMatchObject({
        id: 'reading-1',
        fingerprint: 'fingerprint-1',
        fresh: true,
      });
      expect(current?.reading.statedYears).toBe(3);
      expect(llmProxy.getChatModel).not.toHaveBeenCalled();
    });

    it('returns the newest done reading as stale and starts a fresh one without waiting for it', async () => {
      let release!: () => void;
      invoke.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = () =>
              resolve({ content: JSON.stringify(REPLY), usage_metadata: {} });
          }),
      );
      prisma.profileReading.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(stored);

      const current = await service.current(USER);

      expect(current).toMatchObject({ id: 'reading-1', fresh: false });
      expect(prisma.profileReading.findFirst).toHaveBeenLastCalledWith({
        where: { auth0_user_id: USER, status: 'done' },
        orderBy: { created_at: 'desc' },
        select: { id: true, fingerprint: true, reading: true },
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(invoke).toHaveBeenCalledTimes(1);
      release();
    });

    it('returns null when the user has no reading at all', async () => {
      await expect(service.current(USER)).resolves.toBeNull();
    });
  });

  describe('currentWithItems', () => {
    /** A transaction client serving `reading` and one skill item. */
    const txClient = (reading: unknown) => ({
      profileItemVersion: {
        findMany: jest.fn().mockResolvedValue([{ id: 'v-skill' }]),
      },
      profileReading: { findFirst: jest.fn().mockResolvedValue(reading) },
      $queryRaw: jest.fn().mockResolvedValue([
        {
          kind: 'skill',
          text: 'TypeScript (TS): Built it.',
          evidence: 'Built it.',
          embedding: '[1,0]',
        },
      ]),
    });

    it('reads the reading and its items in one REPEATABLE READ transaction', async () => {
      const client = txClient({ id: 'reading-1', reading: REPLY });
      prisma.$transaction.mockImplementationOnce(
        (fn: (c: unknown) => Promise<unknown>) => fn(client),
      );

      const found = await service.currentWithItems(USER, ['skill']);

      expect(found).toMatchObject({
        id: 'reading-1',
        fresh: true,
        items: [
          {
            kind: 'skill',
            text: 'TypeScript (TS): Built it.',
            evidence: 'Built it.',
            embedding: [1, 0],
          },
        ],
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'RepeatableRead',
      });
      // Everything went through the transaction, nothing around it.
      expect(client.$queryRaw.mock.calls[0].slice(1)).toEqual([
        'reading-1',
        ['skill'],
      ]);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.profileReading.findFirst).not.toHaveBeenCalled();
      expect(llmProxy.getChatModel).not.toHaveBeenCalled();
    });

    it('starts a reading in the background when there is none', async () => {
      prisma.$transaction.mockImplementationOnce(
        (fn: (c: unknown) => Promise<unknown>) => fn(txClient(null)),
      );
      const ensureFresh = jest
        .spyOn(service, 'ensureFresh')
        .mockResolvedValue({ attempt: 'busy', usage: null });

      await expect(service.currentWithItems(USER)).resolves.toBeNull();
      expect(ensureFresh).toHaveBeenCalledWith(USER);
    });
  });

  describe('awaitFreshWithItems', () => {
    const asReading = (id: string, fresh: boolean): ReadingWithItems => ({
      id,
      fingerprint: `fingerprint-of-${id}`,
      fresh,
      reading: {
        skills: [],
        industries: [],
        roleStrengths: {} as ReadingWithItems['reading']['roleStrengths'],
        seniority: 'mid',
        statedYears: null,
        professionalYears: null,
        yearsNote: '',
      },
      items: [],
    });
    const STALE = asReading('reading-old', false);
    const FRESH = asReading('reading-new', true);
    let load: jest.SpyInstance;
    let ensure: jest.SpyInstance;
    /** Resolves the pending ensureFresh call with an outcome. */
    let settle: (attempt: ReadingAttempt, usage?: TokenUsage) => void;

    beforeEach(() => {
      jest.useFakeTimers();
      load = jest.spyOn(service, 'loadWithItems');
      ensure = jest.spyOn(service, 'ensureFresh').mockImplementation(
        () =>
          new Promise<ReadingResult>((resolve) => {
            settle = (attempt, usage) =>
              resolve({ attempt, usage: usage ?? null });
          }),
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const waitLines = () =>
      logger.log.mock.calls
        .map(([message]) => String(message))
        .filter((message) => message.startsWith('Waited '));

    it('returns a fresh reading at once, without asking for one', async () => {
      load.mockResolvedValue(FRESH);

      const wait = await service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
      );

      expect(wait).toEqual({
        reading: FRESH,
        outcome: 'fresh',
        waitedMs: 0,
        usage: null,
      });
      expect(ensure).not.toHaveBeenCalled();
      expect(waitLines()).toEqual([]);
    });

    it("awaits this process's reading and returns it within the wait, with its tokens", async () => {
      // Fresh once this process stored it, not before.
      let stored = false;
      load.mockImplementation(() => Promise.resolve(stored ? FRESH : STALE));

      const wait = service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
      );
      await jest.advanceTimersByTimeAsync(20_000);
      stored = true;
      settle('stored', READ_USAGE);

      await expect(wait).resolves.toEqual({
        reading: FRESH,
        outcome: 'read',
        waitedMs: 20_000,
        usage: READ_USAGE,
      });
      expect(ensure).toHaveBeenCalledWith(USER);
      expect(load).toHaveBeenCalledWith(USER, ['skill']);
      expect(waitLines()).toEqual([
        `Waited 20000 ms for a fresh profile reading of user ${USER}: read`,
      ]);
    });

    it('falls back to the stale reading when the deadline passes, with no tokens to charge', async () => {
      load.mockResolvedValue(STALE);

      const wait = service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
      );
      await jest.advanceTimersByTimeAsync(60_000);

      await expect(wait).resolves.toEqual({
        reading: STALE,
        outcome: 'timeout',
        waitedMs: 60_000,
        usage: null,
      });
      // The call it outlasted ends later: its tokens are not this wait's.
      settle('stored', READ_USAGE);
    });

    it('returns the tokens of a reading call that failed, with the stale reading', async () => {
      load.mockResolvedValue(STALE);

      const wait = service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
      );
      await jest.advanceTimersByTimeAsync(0);
      settle('failed', READ_USAGE);

      await expect(wait).resolves.toEqual({
        reading: STALE,
        outcome: 'failed',
        waitedMs: 0,
        usage: READ_USAGE,
      });
    });

    it("uses a reading made elsewhere while its own request waits for this process's reading slot", async () => {
      // The request never gets its turn here; another instance reads.
      load
        .mockResolvedValueOnce(STALE)
        .mockResolvedValueOnce(STALE)
        .mockResolvedValue(FRESH);

      const wait = service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
      );
      await jest.advanceTimersByTimeAsync(2 * READING_POLL_MS);

      await expect(wait).resolves.toEqual({
        reading: FRESH,
        outcome: 'polled',
        waitedMs: 2 * READING_POLL_MS,
        usage: null,
      });
      expect(load).toHaveBeenCalledTimes(3);
      // It looks no more once it has one.
      await jest.advanceTimersByTimeAsync(10 * READING_POLL_MS);
      expect(load).toHaveBeenCalledTimes(3);
    });

    it('polls every 2 s while another lane or instance holds the claim', async () => {
      load
        .mockResolvedValueOnce(STALE)
        .mockResolvedValueOnce(STALE)
        .mockResolvedValueOnce(STALE)
        .mockResolvedValue(FRESH);

      const wait = service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
      );
      await jest.advanceTimersByTimeAsync(0);
      settle('busy');
      await jest.advanceTimersByTimeAsync(2 * READING_POLL_MS);

      await expect(wait).resolves.toEqual({
        reading: FRESH,
        outcome: 'polled',
        waitedMs: 2 * READING_POLL_MS,
        usage: null,
      });
      // The first look, then one per poll until the fresh one.
      expect(load).toHaveBeenCalledTimes(4);
    });

    it.each<[ReadingAttempt, string]>([
      ['given_up', 'given_up'],
      ['failed', 'failed'],
      ['no_profile', 'no_profile'],
    ])(
      'does not wait when the reading is %s: the stale one is used',
      async (attempt, outcome) => {
        load.mockResolvedValue(STALE);

        const wait = service.awaitFreshWithItems(
          USER,
          ['skill'],
          Date.now() + 60_000,
        );
        await jest.advanceTimersByTimeAsync(0);
        settle(attempt);

        await expect(wait).resolves.toMatchObject({
          reading: STALE,
          outcome,
          waitedMs: 0,
        });
        expect(load).toHaveBeenCalledTimes(1);
      },
    );

    it('stops waiting when its signal aborts', async () => {
      load.mockResolvedValue(null);
      const stop = new AbortController();

      const wait = service.awaitFreshWithItems(
        USER,
        ['skill'],
        Date.now() + 60_000,
        stop.signal,
      );
      await jest.advanceTimersByTimeAsync(5_000);
      stop.abort();

      await expect(wait).resolves.toMatchObject({
        reading: null,
        outcome: 'aborted',
        waitedMs: 5_000,
      });
    });
  });

  describe('readingEstimate', () => {
    it('sizes the call from the system prompt and the input read sends, with the item count', async () => {
      prisma.profileReading.findFirst.mockResolvedValue(null);

      const estimate = await service.readingEstimate(USER);

      expect(estimate).toEqual({
        promptChars:
          PROFILE_READING_SYSTEM_PROMPT.length +
          buildProfileReadingInput(ITEMS).length,
        items: ITEMS.length,
      });
      expect(prisma.profileItemVersion.findMany).toHaveBeenLastCalledWith({
        where: { auth0_user_id: USER, status: ProfileItemStatus.ACTIVE },
        select: { id: true, section_type: true, data: true },
        orderBy: [
          { section_type: 'asc' },
          { created_at: 'asc' },
          { id: 'asc' },
        ],
      });
      expect(invoke).not.toHaveBeenCalled();
    });

    it('is null when no reading call would be made', async () => {
      prisma.profileReading.findFirst.mockResolvedValue({
        status: 'done',
        attempts: 0,
      });

      await expect(service.readingEstimate(USER)).resolves.toBeNull();
    });

    it('expects 300 + 100 completion tokens per item, at most the output cap', () => {
      expect(readingCompletionTokens(8)).toBe(1_100);
      expect(readingCompletionTokens(35)).toBe(3_800);
      expect(readingCompletionTokens(500)).toBe(PROFILE_READING_MAX_TOKENS);
      expect(PROFILE_READING_MAX_TOKENS).toBe(12_000);
    });
  });

  describe('canReadSoon', () => {
    /** The reading of the current profile, and whether one started lately. */
    const arrange = (
      current: { status: string; attempts: number } | null,
      recent: boolean,
    ) =>
      prisma.profileReading.findFirst.mockImplementation(
        (args: { where: Record<string, unknown> }) =>
          Promise.resolve(
            'fingerprint' in args.where
              ? current
              : recent
                ? { id: 'recent' }
                : null,
          ),
      );

    it.each<
      [string, { status: string; attempts: number } | null, boolean, boolean]
    >([
      [
        'a done reading of the current profile',
        { status: 'done', attempts: 0 },
        true,
        true,
      ],
      [
        'a reading of it under way',
        { status: 'running', attempts: 0 },
        true,
        true,
      ],
      ['none, and nothing started lately', null, false, true],
      ['none, another reading started within the window', null, true, false],
      [
        'a failure to retry, outside the window',
        { status: 'failed', attempts: 1 },
        false,
        true,
      ],
      ['a profile given up', { status: 'failed', attempts: 3 }, false, false],
    ])('with %s: %p', async (_label, current, recent, expected) => {
      arrange(current, recent);

      await expect(service.canReadSoon(USER)).resolves.toBe(expected);
      expect(prisma.profileReading.findFirst).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          fingerprint: readingFingerprint(ITEMS.map(({ id }) => id)),
          prompt_version: PROFILE_READING_PROMPT_VERSION,
        },
        select: { status: true, attempts: true },
      });
      expect(prisma.profileReading.findFirst).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          created_at: { gt: expect.any(Date) },
        },
        select: { id: true },
      });
      expect(invoke).not.toHaveBeenCalled();
    });

    it('cannot read a user without profile items', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([]);

      await expect(service.canReadSoon(USER)).resolves.toBe(false);
      expect(prisma.profileReading.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('needsReading', () => {
    it.each<[string, { status: string; attempts: number } | null, boolean]>([
      ['no reading of the current profile', null, true],
      ['a running claim', { status: 'running', attempts: 0 }, true],
      ['a failed reading to retry', { status: 'failed', attempts: 2 }, true],
      ['a done reading', { status: 'done', attempts: 0 }, false],
      ['a profile given up', { status: 'failed', attempts: 3 }, false],
    ])('with %s: %p', async (_label, row, expected) => {
      prisma.profileReading.findFirst.mockResolvedValue(row);

      await expect(service.needsReading(USER)).resolves.toBe(expected);
      expect(prisma.profileReading.findFirst).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          fingerprint: readingFingerprint(ITEMS.map(({ id }) => id)),
          prompt_version: PROFILE_READING_PROMPT_VERSION,
        },
        select: { status: true, attempts: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    });

    it('needs none for a user without profile items', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([]);

      await expect(service.needsReading(USER)).resolves.toBe(false);
      expect(prisma.profileReading.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('ensureFresh', () => {
    it('claims with ON CONFLICT DO NOTHING under the user lock, reads once and stores the items', async () => {
      await service.ensureFresh(USER);

      const claimSql = txSql();
      expect(claimSql[0]).toContain('pg_advisory_xact_lock');
      expect(
        claimSql.find((sql) =>
          sql.includes('INSERT INTO user_content.profile_readings\n'),
        ),
      ).toContain(
        'ON CONFLICT (auth0_user_id, fingerprint, prompt_version) DO NOTHING',
      );
      expect(llmProxy.getChatModel).toHaveBeenCalledWith('quality', undefined, {
        maxTokens: 12_000,
      });
      expect(extractor.runQualityModelCall).toHaveBeenCalledTimes(1);
      // A match run waits on it: ahead of the bulk extractions.
      expect(extractor.runQualityModelCall.mock.calls[0][0]).toBe('high');
      expect(invoke).toHaveBeenCalledTimes(1);

      // The prompt carries no PII key.
      const [, human] = invoke.mock.calls[0][0] as Array<{ content: string }>;
      expect(human.content).not.toContain('Ada');
      expect(human.content).toContain('## EXPERIENCE');

      // Skill, industry and the narrative chunks (titles, descriptions, highlights).
      expect(llmProxy.generateEmbeddings).toHaveBeenCalledWith(
        [
          'TypeScript (TS): Built the billing API in TypeScript.',
          'Fintech',
          '3+ years building APIs',
          `Backend Engineer at ${SECRET}`,
          'Built the billing API in TypeScript.',
          'Cut invoice time by half',
          'Ledger',
          'A double-entry ledger.',
        ],
        'search_document',
      );
      const stored = tx.$executeRaw.mock.calls.map(sqlOf);
      expect(stored.some((sql) => sql.includes("SET status = 'done'"))).toBe(
        true,
      );
      expect(
        stored.some((sql) =>
          sql.includes('INSERT INTO user_content.profile_reading_items'),
        ),
      ).toBe(true);
      // Then the user's older done and failed readings go, in the same
      // transaction.
      const cleanup = tx.$executeRaw.mock.calls.find((call) =>
        sqlOf(call).includes('DELETE FROM user_content.profile_readings'),
      )!;
      expect(sqlOf(cleanup)).toContain("status IN ('done', 'failed')");
      expect(sqlOf(cleanup)).toContain('created_at < ');
      expect(cleanup.slice(1, 3)).toEqual([USER, 'reading-new']);
    });

    it.each([
      [
        'a done reading of this profile',
        { status: 'done', lapsed: true, attempts: 1 },
      ],
      ['a running claim', { status: 'running', lapsed: false, attempts: 1 }],
      [
        'a reading that failed 3 times',
        { status: 'failed', lapsed: true, attempts: 3 },
      ],
    ])('makes no call when it finds %s', async (_label, row) => {
      existing = { id: 'reading-1', ...row };

      await service.ensureFresh(USER);

      expect(invoke).not.toHaveBeenCalled();
    });

    it.each<[string, () => void, ReadingAttempt]>([
      [
        'a done reading',
        () =>
          (existing = { id: 'r', status: 'done', lapsed: false, attempts: 0 }),
        'already_read',
      ],
      [
        'a running claim',
        () =>
          (existing = {
            id: 'r',
            status: 'running',
            lapsed: false,
            attempts: 0,
          }),
        'busy',
      ],
      ['a recent reading (rate limit)', () => (recent = true), 'busy'],
      [
        'a claim inserted first by another instance',
        () => (conflict = true),
        'busy',
      ],
      [
        'a profile that failed 3 times',
        () =>
          (existing = { id: 'r', status: 'failed', lapsed: true, attempts: 3 }),
        'given_up',
      ],
      ['nothing in the way', () => undefined, 'stored'],
    ])('reports what it did: %s gives %s', async (_label, arrange, attempt) => {
      arrange();

      await expect(service.ensureFresh(USER)).resolves.toEqual({
        attempt,
        // Only a call made here has tokens.
        usage: attempt === 'stored' ? READ_USAGE : null,
      });
    });

    it('reports no_profile for a user without profile items', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([]);

      await expect(service.ensureFresh(USER)).resolves.toEqual({
        attempt: 'no_profile',
        usage: null,
      });
    });

    it('makes no call when another instance inserted the claim first', async () => {
      conflict = true;

      await service.ensureFresh(USER);

      expect(invoke).not.toHaveBeenCalled();
    });

    it('claims from the version ids alone: no item data and no chat model without a claim', async () => {
      conflict = true;

      await service.ensureFresh(USER);

      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, status: ProfileItemStatus.ACTIVE },
        select: { id: true },
      });
      expect(llmProxy.getChatModel).not.toHaveBeenCalled();
      // The claim names no model yet.
      const insert = tx.$queryRaw.mock.calls
        .map(sqlOf)
        .find((sql) =>
          sql.includes('INSERT INTO user_content.profile_readings'),
        );
      expect(insert).toContain("'', 'running'");
    });

    it('then reads the claimed versions and records the model with the result', async () => {
      await service.ensureFresh(USER);

      const order = (mock: jest.Mock) => mock.mock.invocationCallOrder[0];
      expect(order(prisma.$transaction)).toBeLessThan(
        order(llmProxy.getChatModel),
      );
      expect(prisma.profileItemVersion.findMany).toHaveBeenLastCalledWith({
        where: { id: { in: ITEMS.map((item) => item.id) } },
        select: { id: true, section_type: true, data: true },
        orderBy: [
          { section_type: 'asc' },
          { created_at: 'asc' },
          { id: 'asc' },
        ],
      });
      const done = tx.$executeRaw.mock.calls.find((call) =>
        sqlOf(call).includes("SET status = 'done'"),
      )!;
      expect(done[1]).toBe('quality-model');
    });

    it('claims nothing for a reading waiting for its turn', async () => {
      let release!: () => void;
      invoke.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () =>
              resolve({ content: JSON.stringify(REPLY), usage_metadata: {} });
          }),
      );
      const claims = () =>
        tx.$queryRaw.mock.calls
          .map(sqlOf)
          .filter((sql) =>
            sql.includes('INSERT INTO user_content.profile_readings'),
          ).length;

      const first = service.ensureFresh('auth0|one');
      const second = service.ensureFresh('auth0|two');
      await new Promise((resolve) => setTimeout(resolve, 20));

      // The first reading is in its model call; the second has not claimed.
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(claims()).toBe(1);
      release();
      await Promise.all([first, second]);
      expect(claims()).toBe(2);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it('runs one reading call at a time per process, inside the shared limiter', async () => {
      let inFlight = 0;
      let most = 0;
      extractor.runQualityModelCall.mockImplementation(
        async (_priority: string, task: () => Promise<unknown>) => {
          inFlight++;
          most = Math.max(most, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 20));
          try {
            return await task();
          } finally {
            inFlight--;
          }
        },
      );

      await Promise.all([
        service.ensureFresh('auth0|one'),
        service.ensureFresh('auth0|two'),
        service.ensureFresh('auth0|three'),
      ]);

      expect(extractor.runQualityModelCall).toHaveBeenCalledTimes(3);
      expect(most).toBe(1);
    });

    it('loads the items of the asked kinds only', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          kind: 'skill',
          text: 'Go: Built it.',
          evidence: 'Built it.',
          embedding: '[1,0]',
        },
      ]);

      const items = await service.items('reading-1', ['skill']);
      await service.items('reading-1');

      expect(items).toEqual([
        {
          kind: 'skill',
          text: 'Go: Built it.',
          evidence: 'Built it.',
          embedding: [1, 0],
        },
      ]);
      const [[strings, ...first], [, ...all]] = prisma.$queryRaw.mock
        .calls as Array<[TemplateStringsArray, ...unknown[]]>;
      expect(strings.join('?')).toContain('kind = ANY(?::text[])');
      expect(first).toEqual(['reading-1', ['skill']]);
      expect(all).toEqual(['reading-1', ['skill', 'industry', 'narrative']]);
    });

    it('makes no call when a reading of the user started within 10 minutes', async () => {
      recent = true;

      await service.ensureFresh(USER);

      expect(invoke).not.toHaveBeenCalled();
      expect(
        tx.$queryRaw.mock.calls
          .map(sqlOf)
          .find((sql) => sql.includes('LIMIT 1')),
      ).toContain("interval '10 minutes'");
    });

    it.each([
      [
        'a running claim older than 10 minutes',
        { status: 'running', lapsed: true, attempts: 0 },
      ],
      [
        'a lapsed claim of a profile that failed 3 times before',
        { status: 'running', lapsed: true, attempts: 3 },
      ],
      [
        'a reading that failed twice',
        { status: 'failed', lapsed: false, attempts: 2 },
      ],
    ])('takes over %s without counting a failure', async (_label, row) => {
      existing = { id: 'reading-1', ...row };

      await service.ensureFresh(USER);

      const takeover = tx.$queryRaw.mock.calls
        .map(sqlOf)
        .find((sql) => sql.includes('UPDATE'));
      expect(takeover).toContain("SET status = 'running'");
      expect(takeover).not.toContain('attempts = attempts + 1');
      expect(takeover).toContain("status = 'failed' AND attempts < ");
      expect(invoke).toHaveBeenCalledTimes(1);
    });

    it('makes no call for a user without profile items', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([]);

      await service.ensureFresh(USER);

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    });

    it('marks the reading failed without profile text, keeps the last good one, and never rejects', async () => {
      invoke.mockResolvedValue({
        content: `Sorry, I cannot read ${SECRET}.`,
        usage_metadata: { input_tokens: 3300, output_tokens: 12 },
      });

      await expect(service.ensureFresh(USER)).resolves.toEqual({
        attempt: 'failed',
        usage: {
          promptTokens: 3300,
          completionTokens: 12,
          model: 'quality-model',
        },
      });

      const [failed] = prisma.$executeRaw.mock.calls;
      expect(sqlOf(failed)).toContain("SET status = 'failed'");
      expect(sqlOf(failed)).toContain('attempts = attempts + 1');
      expect(sqlOf(failed)).toContain('AND created_at = ');
      const values = failed.slice(1);
      expect(values).toEqual(
        expect.arrayContaining([
          'The reply is not a JSON object',
          3300,
          12,
          'reading-new',
        ]),
      );
      expect(JSON.stringify(values)).not.toContain(SECRET);
      // No row is deleted and nothing is stored: the last good reading stays.
      expect(
        [...txSql(), ...prisma.$executeRaw.mock.calls.map(sqlOf)].some((sql) =>
          /DELETE|SET status = 'done'/.test(sql),
        ),
      ).toBe(false);
      const logged = JSON.stringify([
        ...logger.log.mock.calls,
        ...logger.warn.mock.calls,
        ...logger.error.mock.calls,
      ]);
      expect(logged).toContain('failed: The reply is not a JSON object');
      expect(logged).not.toContain(SECRET);
      expect(logged).not.toContain('billing API');
    });

    it('marks the reading failed when the embeddings fail, keeping the token usage', async () => {
      llmProxy.generateEmbeddings.mockRejectedValue(
        new Error('Embedding generation failed: throttled'),
      );

      await service.ensureFresh(USER);

      const [failed] = prisma.$executeRaw.mock.calls;
      expect(failed.slice(1)).toEqual(
        expect.arrayContaining([
          'Error: Embedding generation failed: throttled',
          3300,
          3200,
        ]),
      );
    });

    it('drops its result when the claim was taken over meanwhile', async () => {
      tx.$executeRaw.mockImplementation((strings: TemplateStringsArray) =>
        Promise.resolve(
          strings.join('?').includes("SET status = 'done'") ? 0 : 1,
        ),
      );

      await service.ensureFresh(USER);

      expect(
        tx.$executeRaw.mock.calls
          .map(sqlOf)
          .some((sql) => sql.includes('profile_reading_items')),
      ).toBe(false);
      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('was taken over meanwhile'),
      );
    });
  });
});
