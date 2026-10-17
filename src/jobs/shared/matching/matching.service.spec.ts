import { Test, TestingModule } from '@nestjs/testing';
import { SectionType, ProfileItemStatus, CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';
import {
  DEFAULT_MATCH_CONCURRENCY,
  matchConcurrency,
  MatchingService,
} from './matching.service';

describe('matchConcurrency', () => {
  it.each<[string | undefined, number]>([
    [undefined, DEFAULT_MATCH_CONCURRENCY],
    ['', DEFAULT_MATCH_CONCURRENCY],
    ['fast', DEFAULT_MATCH_CONCURRENCY],
    ['2.5', DEFAULT_MATCH_CONCURRENCY],
    ['3', 3],
    ['0', 1],
    ['-4', 1],
    ['50', 8],
  ])('reads %p as %p', (raw, expected) => {
    expect(matchConcurrency(raw)).toBe(expected);
  });

  it('defaults to 4 so the judge, which every job calls, stays busy', () => {
    expect(DEFAULT_MATCH_CONCURRENCY).toBe(4);
  });
});
import { JobEvaluatedEvent, MAX_JOBS_PER_MATCH } from './matching.types';
import { MATCH_SCORE_VERSION, type JudgedScore } from './match-judge.reply';
import { type JudgeOutcome, MatchJudgeService } from './match-judge.service';
import { buildProfileInput, profileFingerprint } from './profile-input';
import {
  ExtractionAbortedError,
  RequirementExtraction,
  RequirementExtractorService,
} from '../extraction/requirement-extractor.service';
import type { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../logger/logger.service';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
import { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { JobListing } from '../../types/job.types';
import {
  CachedJobRequirements,
  ExtractedRequirements,
} from '../types/job-requirements.types';

const USER_ID = 'auth0|test-user';

let itemCounter = 0;

/** Build an ACTIVE profile item of the given section type. */
const profileItem = (
  sectionType: SectionType,
  data: unknown,
  createdAt = new Date('2026-01-01'),
): ProfileItemVersion => ({
  id: `item-${++itemCounter}`,
  auth0_user_id: USER_ID,
  canonical_id: `canonical-${itemCounter}`,
  section_type: sectionType,
  version: 1,
  parent_id: null,
  status: ProfileItemStatus.ACTIVE,
  created_by: CreatorType.USER,
  created_at: createdAt,
  user_approved: true,
  user_edited: false,
  data: data as JsonValue,
});

/**
 * SKILLS items in the real stored shape: one item per skill,
 * `{ skill_name, category, proficiency }` (`skillSchema`).
 */
const skillItems = (...names: string[]): ProfileItemVersion[] =>
  names.map((name) =>
    profileItem(SectionType.SKILLS, {
      skill_name: name,
      category: 'Programming Language',
      proficiency: 'Advanced',
    }),
  );

/** EXPERIENCE item in the real stored shape (`experienceSchema`). */
const experienceSection = (overrides: Record<string, unknown> = {}) =>
  profileItem(SectionType.EXPERIENCE, {
    job_title: 'Senior Software Engineer',
    company_name: 'Acme Payments',
    start_date: '2018-01-01',
    end_date: null,
    description: 'Built payment processing systems for fintech clients.',
    highlights: ['Scaled transaction throughput'],
    ...overrides,
  });

const createJob = (overrides: Partial<JobListing> = {}): JobListing => ({
  id: 'job-001',
  title: 'Senior Frontend Developer',
  company: 'Tech Corp',
  description: 'A job description.',
  url: 'https://example.com/jobs/001',
  location: 'Remote',
  postedDate: new Date('2026-06-01'),
  source: 'jsearch',
  ...overrides,
});

const createRequirements = (
  overrides: Partial<ExtractedRequirements> = {},
): ExtractedRequirements => ({
  mustHaveSkills: ['React', 'TypeScript'],
  niceToHaveSkills: [],
  minYearsExperience: 0,
  seniorityLevel: 'senior',
  domain: '',
  roleCategory: '',
  confidence: 0.9,
  extractedAt: new Date('2026-06-01'),
  modelUsed: 'test-model',
  ...overrides,
});

const cached = (
  requirements: ExtractedRequirements,
): CachedJobRequirements => ({
  id: 'cache-1',
  jobHash: 'hash',
  requirements,
  createdAt: new Date('2026-06-01'),
  updatedAt: new Date('2026-06-01'),
});

/** An extractor result; a cache hit unless overridden. */
const extraction = (
  requirements: ExtractedRequirements = createRequirements(),
  overrides: Partial<RequirementExtraction> = {},
): RequirementExtraction => ({
  requirements: cached(requirements),
  usage: null,
  fallback: false,
  fromCache: true,
  ...overrides,
});

/** Tokens of one judge call. */
const judgeUsage: TokenUsage = {
  promptTokens: 3000,
  completionTokens: 600,
  model: 'fast-model',
};

/**
 * A stand-in for the judge's score: every must-have met, and the more
 * must-haves a job lists the lower its overall, so each job of a batch can
 * get its own.
 */
const fakeJudged = (requirements: ExtractedRequirements): JudgedScore => ({
  version: MATCH_SCORE_VERSION,
  model: 'fast-model',
  overall: 100 - 10 * requirements.mustHaveSkills.length,
  requirements: requirements.mustHaveSkills.map((text) => ({
    text,
    kind: 'must',
    met: true,
    evidence: `Uses ${text}`,
  })),
  experience: null,
  role: null,
  summary: `Meets all ${requirements.mustHaveSkills.length} must-haves.`,
});

describe('MatchingService', () => {
  let service: MatchingService;
  let mockProfileVersion: { getActiveProfile: jest.Mock };
  let mockExtractor: { extractRequirementsWithUsage: jest.Mock };
  let mockLogger: Record<'log' | 'error' | 'warn' | 'debug', jest.Mock>;
  let mockJudge: { judge: jest.Mock };

  /** Give each job id its own extractor result. */
  const extractionsById = (byId: Record<string, RequirementExtraction>) =>
    mockExtractor.extractRequirementsWithUsage.mockImplementation(
      (job: JobListing) => Promise.resolve(byId[job.id]),
    );

  beforeEach(async () => {
    itemCounter = 0;

    mockProfileVersion = { getActiveProfile: jest.fn().mockResolvedValue([]) };
    mockExtractor = {
      extractRequirementsWithUsage: jest.fn().mockResolvedValue(extraction()),
    };

    mockLogger = {
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
    };

    mockJudge = {
      judge: jest.fn(
        (
          _profile: string,
          _job: JobListing,
          requirements: ExtractedRequirements,
        ): Promise<JudgeOutcome> =>
          Promise.resolve({
            score: fakeJudged(requirements),
            usage: [judgeUsage],
          }),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchingService,
        { provide: ProfileVersionService, useValue: mockProfileVersion },
        { provide: RequirementExtractorService, useValue: mockExtractor },
        { provide: LoggerService, useValue: mockLogger },
        { provide: MatchJudgeService, useValue: mockJudge },
      ],
    }).compile();

    service = module.get<MatchingService>(MatchingService);
  });

  describe('matchJobs', () => {
    it('returns an empty result without touching the profile when given no jobs', async () => {
      await expect(service.matchJobs(USER_ID, [])).resolves.toEqual({
        matches: [],
        failed: [],
        usage: [],
        cachedJobs: 0,
        extractedJobs: 0,
      });
      expect(mockProfileVersion.getActiveProfile).not.toHaveBeenCalled();
      expect(mockJudge.judge).not.toHaveBeenCalled();
    });

    it(`throws a RangeError for more than ${MAX_JOBS_PER_MATCH} jobs before any work`, async () => {
      const jobs = Array.from({ length: MAX_JOBS_PER_MATCH + 1 }, (_, i) =>
        createJob({ id: `job-${i}` }),
      );

      await expect(service.matchJobs(USER_ID, jobs)).rejects.toThrow(
        RangeError,
      );
      expect(mockProfileVersion.getActiveProfile).not.toHaveBeenCalled();
      expect(mockExtractor.extractRequirementsWithUsage).not.toHaveBeenCalled();
      expect(mockJudge.judge).not.toHaveBeenCalled();
    });

    it(`accepts exactly ${MAX_JOBS_PER_MATCH} jobs`, async () => {
      const jobs = Array.from({ length: MAX_JOBS_PER_MATCH }, (_, i) =>
        createJob({ id: `job-${i}` }),
      );

      const result = await service.matchJobs(USER_ID, jobs);

      expect(result.matches).toHaveLength(MAX_JOBS_PER_MATCH);
    });

    it('returns one judged score per job with its listing and the profile fingerprint, sorted by overall descending', async () => {
      const items = skillItems('React');
      mockProfileVersion.getActiveProfile.mockResolvedValue(items);
      const mustHavesByJob: Record<string, string[]> = {
        'job-1': ['React', 'TypeScript'],
        'job-2': ['React', 'Rust', 'Go', 'Haskell'],
        'job-3': ['Rust'],
        'job-4': ['TypeScript', 'Go', 'Rust'],
      };
      extractionsById(
        Object.fromEntries(
          Object.entries(mustHavesByJob).map(([id, mustHaveSkills]) => [
            id,
            extraction(createRequirements({ mustHaveSkills })),
          ]),
        ),
      );
      const jobs = Object.keys(mustHavesByJob).map((id) =>
        createJob({ id, title: `Job ${id}`, company: `Company ${id}` }),
      );

      const { matches } = await service.matchJobs(USER_ID, jobs);

      expect(matches.map((match) => [match.jobId, match.overall])).toEqual([
        ['job-3', 90],
        ['job-1', 80],
        ['job-4', 70],
        ['job-2', 60],
      ]);
      expect(matches[0]).toStrictEqual({
        ...fakeJudged(createRequirements({ mustHaveSkills: ['Rust'] })),
        jobId: 'job-3',
        source: 'jsearch',
        jobTitle: 'Job job-3',
        company: 'Company job-3',
        profileFingerprint: profileFingerprint(items.map((item) => item.id)),
      });
    });

    it('carries each listing source and id onto its score', async () => {
      const { matches } = await service.matchJobs(USER_ID, [
        createJob({ id: 'same-id', source: 'jsearch' }),
        createJob({ id: 'other-id', source: 'fixture' }),
      ]);

      expect(
        matches.map(({ source, jobId }) => `${source}:${jobId}`).sort(),
      ).toEqual(['fixture:other-id', 'jsearch:same-id']);
    });

    it('never logs the role title or a skill next to the user id', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        ...skillItems('Quantum Knitting'),
        experienceSection({ job_title: 'Principal Quantum Wrangler' }),
      ]);

      await service.matchJobs(USER_ID, [createJob()]);

      const logged = Object.values(mockLogger)
        .flatMap((fn) => fn.mock.calls)
        .map((args) => args.map(String).join(' '));
      expect(logged.some((line) => line.includes(USER_ID))).toBe(true);
      expect(logged.filter((line) => line.includes('Quantum'))).toEqual([]);
    });

    it('reads the profile once for the whole batch and judges every job against it', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue(
        skillItems('React'),
      );

      await service.matchJobs(USER_ID, [
        createJob({ id: 'a' }),
        createJob({ id: 'b' }),
        createJob({ id: 'c' }),
      ]);

      expect(mockProfileVersion.getActiveProfile).toHaveBeenCalledTimes(1);
      expect(mockProfileVersion.getActiveProfile).toHaveBeenCalledWith(USER_ID);
      expect(mockJudge.judge).toHaveBeenCalledTimes(3);
      const profiles = new Set(
        mockJudge.judge.mock.calls.map(([profile]: [string]) => profile),
      );
      expect(profiles.size).toBe(1);
    });

    it("judges each job with the whole profile (PII stripped), the listing and the job's requirements", async () => {
      const about = profileItem(
        SectionType.ABOUT_ME,
        { name: 'Ada', email: 'ada@example.com', summary: 'Backend engineer' },
        new Date('2026-01-03'),
      );
      const skills = skillItems('React', 'TypeScript');
      const experience = experienceSection();
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experience,
        ...skills,
        about,
      ]);
      const requirements = createRequirements({
        mustHaveSkills: ['React', 'Kubernetes'],
        niceToHaveSkills: ['Terraform'],
      });
      mockExtractor.extractRequirementsWithUsage.mockResolvedValue(
        extraction(requirements),
      );
      const job = createJob();

      await service.matchJobs(USER_ID, [job]);

      // Every section, in a stable order (section, then creation, then id).
      expect(mockJudge.judge).toHaveBeenCalledWith(
        buildProfileInput([about, experience, ...skills]),
        job,
        requirements,
        'normal',
        // No cancel signal was given.
        undefined,
      );
      const [profile] = mockJudge.judge.mock.calls[0] as [string];
      expect(profile).toContain('Backend engineer');
      expect(profile).not.toMatch(/Ada|example\.com/);
    });

    it('puts a job whose extraction throws into failed, keeping the rest', async () => {
      mockExtractor.extractRequirementsWithUsage.mockImplementation(
        (job: JobListing) =>
          job.id === 'broken'
            ? Promise.reject(new Error('extraction failed'))
            : Promise.resolve(extraction()),
      );

      const result = await service.matchJobs(USER_ID, [
        createJob({ id: 'ok-1' }),
        createJob({ id: 'broken' }),
        createJob({ id: 'ok-2' }),
      ]);

      expect(result.matches.map((r) => r.jobId).sort()).toEqual([
        'ok-1',
        'ok-2',
      ]);
      expect(result.failed.map((job) => job.id)).toEqual(['broken']);
    });

    it('never judges a keyword-fallback extraction but still reports its usage', async () => {
      const failedCallUsage: TokenUsage = {
        promptTokens: 900,
        completionTokens: 20,
        model: 'quality-model',
      };
      extractionsById({
        ok: extraction(),
        fallback: extraction(createRequirements({ confidence: 0 }), {
          fallback: true,
          fromCache: false,
          usage: failedCallUsage,
        }),
      });

      const result = await service.matchJobs(USER_ID, [
        createJob({ id: 'ok' }),
        createJob({ id: 'fallback' }),
      ]);

      expect(result.matches.map((r) => r.jobId)).toEqual(['ok']);
      expect(result.failed.map((job) => job.id)).toEqual(['fallback']);
      expect(result.usage).toEqual([judgeUsage, failedCallUsage]);
      expect(result.cachedJobs).toBe(1);
      expect(result.extractedJobs).toBe(0);
      expect(mockJudge.judge).toHaveBeenCalledTimes(1);
    });

    it('puts a job whose judge reply cannot be read into failed, keeping the tokens of both attempts', async () => {
      const extractionUsage: TokenUsage = {
        promptTokens: 1000,
        completionTokens: 100,
        model: 'quality-model',
      };
      extractionsById({
        ok: extraction(),
        unreadable: extraction(createRequirements(), {
          fromCache: false,
          usage: extractionUsage,
        }),
      });
      mockJudge.judge.mockImplementation(
        (
          _profile: string,
          job: JobListing,
          requirements: ExtractedRequirements,
        ): Promise<JudgeOutcome> =>
          Promise.resolve(
            job.id === 'unreadable'
              ? { score: null, usage: [judgeUsage, judgeUsage] }
              : { score: fakeJudged(requirements), usage: [judgeUsage] },
          ),
      );
      const previous = process.env.JOBS_MATCH_CONCURRENCY;
      process.env.JOBS_MATCH_CONCURRENCY = '1';
      try {
        const result = await service.matchJobs(USER_ID, [
          createJob({ id: 'ok' }),
          createJob({ id: 'unreadable' }),
        ]);

        expect(result.matches.map((r) => r.jobId)).toEqual(['ok']);
        expect(result.failed.map((job) => job.id)).toEqual(['unreadable']);
        expect(result.usage).toEqual([
          judgeUsage,
          extractionUsage,
          judgeUsage,
          judgeUsage,
        ]);
      } finally {
        if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
        else process.env.JOBS_MATCH_CONCURRENCY = previous;
      }
    });

    it('puts a job whose judge call fails into failed, logging it and keeping its extraction usage', async () => {
      const extractionUsage: TokenUsage = {
        promptTokens: 1000,
        completionTokens: 100,
        model: 'quality-model',
      };
      extractionsById({
        ok: extraction(),
        unjudged: extraction(createRequirements(), {
          fromCache: false,
          usage: extractionUsage,
        }),
      });
      mockJudge.judge.mockImplementation(
        (
          _profile: string,
          job: JobListing,
          requirements: ExtractedRequirements,
        ): Promise<JudgeOutcome> =>
          job.id === 'unjudged'
            ? Promise.reject(new Error('model throttled'))
            : Promise.resolve({
                score: fakeJudged(requirements),
                usage: [judgeUsage],
              }),
      );

      const result = await service.matchJobs(USER_ID, [
        createJob({ id: 'ok' }),
        createJob({ id: 'unjudged' }),
      ]);

      expect(result.matches.map((r) => r.jobId)).toEqual(['ok']);
      expect(result.failed.map((job) => job.id)).toEqual(['unjudged']);
      expect(result.usage).toEqual(
        expect.arrayContaining([judgeUsage, extractionUsage]),
      );
      expect(result.usage).toHaveLength(2);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /Failed to judge job .*unjudged.*model throttled/,
        ),
        expect.anything(),
      );
    });

    it('counts cached and freshly extracted jobs and returns every usage entry once', async () => {
      const extractionUsage: TokenUsage = {
        promptTokens: 1000,
        completionTokens: 100,
        model: 'quality-model',
      };
      extractionsById({
        fresh: extraction(createRequirements(), {
          fromCache: false,
          usage: extractionUsage,
        }),
        hit: extraction(),
      });

      const result = await service.matchJobs(USER_ID, [
        createJob({ id: 'fresh' }),
        createJob({ id: 'hit' }),
      ]);

      expect(result.cachedJobs).toBe(1);
      expect(result.extractedJobs).toBe(1);
      // The extraction of the fresh job and one judge call per job.
      expect(result.usage).toEqual(
        expect.arrayContaining([extractionUsage, judgeUsage]),
      );
      expect(result.usage).toHaveLength(3);
      expect(result.usage.filter((usage) => usage === judgeUsage)).toHaveLength(
        2,
      );
    });

    it('passes the batch priority to every extraction and judge call, normal by default', async () => {
      const jobs = ['job-1', 'job-2'].map((id) => createJob({ id }));

      await service.matchJobs(USER_ID, jobs, { priority: 'high' });
      await service.matchJobs(USER_ID, jobs.slice(0, 1));

      expect(
        mockExtractor.extractRequirementsWithUsage.mock.calls.map(
          ([job, options]: [JobListing, unknown]) => [job.id, options],
        ),
      ).toEqual([
        ['job-1', { priority: 'high' }],
        ['job-2', { priority: 'high' }],
        ['job-1', { priority: 'normal' }],
      ]);
      expect(
        mockJudge.judge.mock.calls.map(
          ([, job, , priority]: [string, JobListing, unknown, string]) => [
            job.id,
            priority,
          ],
        ),
      ).toEqual([
        ['job-1', 'high'],
        ['job-2', 'high'],
        ['job-1', 'normal'],
      ]);
    });
  });

  describe('onJobEvaluated hook', () => {
    const extractionUsage: TokenUsage = {
      promptTokens: 1000,
      completionTokens: 100,
      model: 'quality-model',
    };
    const fallbackUsage: TokenUsage = {
      promptTokens: 900,
      completionTokens: 20,
      model: 'quality-model',
    };

    /**
     * One job per outcome: a cache hit, a fresh extraction, a keyword
     * fallback and a throwing extraction.
     */
    const mixedBatch = (): JobListing[] => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        ...skillItems('React', 'TypeScript'),
        experienceSection(),
      ]);
      const byId: Record<string, RequirementExtraction> = {
        cached: extraction(),
        extracted: extraction(
          createRequirements({ mustHaveSkills: ['React', 'Go', 'Rust'] }),
          { fromCache: false, usage: extractionUsage },
        ),
        fallback: extraction(createRequirements({ confidence: 0 }), {
          fallback: true,
          fromCache: false,
          usage: fallbackUsage,
        }),
      };
      mockExtractor.extractRequirementsWithUsage.mockImplementation(
        (job: JobListing) =>
          job.id === 'broken'
            ? Promise.reject(new Error('extraction failed'))
            : Promise.resolve(byId[job.id]),
      );
      return ['cached', 'extracted', 'fallback', 'broken'].map((id) =>
        createJob({ id, title: `Job ${id}` }),
      );
    };

    it('reports each job once with its final score, every usage entry and the cache flag', async () => {
      const jobs = mixedBatch();
      const events: JobEvaluatedEvent[] = [];

      const result = await service.matchJobs(USER_ID, jobs, {
        onJobEvaluated: (event) => {
          events.push(event);
        },
      });

      expect(events.map((event) => event.job.id).sort()).toEqual([
        'broken',
        'cached',
        'extracted',
        'fallback',
      ]);
      const eventOf = (id: string): JobEvaluatedEvent =>
        events.find((event) => event.job.id === id)!;
      const finalOf = (id: string) =>
        result.matches.find((match) => match.jobId === id)!;

      expect(eventOf('cached')).toStrictEqual({
        job: jobs[0],
        score: finalOf('cached'),
        usage: [judgeUsage],
        fromCache: true,
      });
      expect(eventOf('extracted')).toStrictEqual({
        job: jobs[1],
        score: finalOf('extracted'),
        usage: [extractionUsage, judgeUsage],
        fromCache: false,
      });
      expect(eventOf('fallback')).toStrictEqual({
        job: jobs[2],
        score: null,
        usage: [fallbackUsage],
        fromCache: false,
      });
      expect(eventOf('broken')).toStrictEqual({
        job: jobs[3],
        score: null,
        usage: [],
        fromCache: false,
      });
      // The events carry each token entry once; so does the result.
      expect(result.usage).toHaveLength(
        events.reduce((sum, event) => sum + event.usage.length, 0),
      );
    });

    it('fires in completion order and resolves only after every hook settled', async () => {
      const previous = process.env.JOBS_MATCH_CONCURRENCY;
      process.env.JOBS_MATCH_CONCURRENCY = '2';
      try {
        let releaseSlow!: () => void;
        const slowGate = new Promise<void>((resolve) => {
          releaseSlow = resolve;
        });
        mockExtractor.extractRequirementsWithUsage.mockImplementation(
          async (job: JobListing) => {
            if (job.id === 'slow') await slowGate;
            return extraction();
          },
        );
        const order: string[] = [];
        let settled = 0;

        await service.matchJobs(
          USER_ID,
          ['slow', 'quick-1', 'quick-2'].map((id) => createJob({ id })),
          {
            onJobEvaluated: async ({ job }) => {
              order.push(job.id);
              if (job.id === 'quick-2') releaseSlow();
              await new Promise((resolve) => setImmediate(resolve));
              settled++;
            },
          },
        );

        expect(order).toEqual(['quick-1', 'quick-2', 'slow']);
        expect(settled).toBe(3);
      } finally {
        if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
        else process.env.JOBS_MATCH_CONCURRENCY = previous;
      }
    });

    it('returns exactly the result of a match without hooks', async () => {
      const jobs = mixedBatch();

      const without = await service.matchJobs(USER_ID, jobs);
      const withHook = await service.matchJobs(USER_ID, jobs, {
        onJobEvaluated: (event) => {
          if (event.score) event.score.overall = 0;
          event.usage.length = 0;
        },
      });

      expect(withHook).toStrictEqual(without);
      expect(JSON.stringify(withHook)).toBe(JSON.stringify(without));
    });

    it('logs a throwing or rejecting hook and still completes the match', async () => {
      const jobs = mixedBatch();
      const without = await service.matchJobs(USER_ID, jobs);
      mockLogger.error.mockClear();
      const seen: string[] = [];

      const result = await service.matchJobs(USER_ID, jobs, {
        onJobEvaluated: ({ job }) => {
          seen.push(job.id);
          if (job.id === 'cached') throw new Error('state store down');
          if (job.id === 'extracted') {
            return Promise.reject(new Error('state write timed out'));
          }
        },
      });

      expect(result).toStrictEqual(without);
      expect(seen.sort()).toEqual([
        'broken',
        'cached',
        'extracted',
        'fallback',
      ]);
      const logged = mockLogger.error.mock.calls.map(([message]) =>
        String(message),
      );
      expect(logged).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/cached.*state store down/),
          expect.stringMatching(/extracted.*state write timed out/),
        ]),
      );
    });
  });

  describe('cancel signal', () => {
    const withConcurrency = async (
      value: string,
      run: () => Promise<void>,
    ): Promise<void> => {
      const previous = process.env.JOBS_MATCH_CONCURRENCY;
      process.env.JOBS_MATCH_CONCURRENCY = value;
      try {
        await run();
      } finally {
        if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
        else process.env.JOBS_MATCH_CONCURRENCY = previous;
      }
    };

    it('stops extracting and judging once aborted', async () => {
      await withConcurrency('1', async () => {
        const controller = new AbortController();
        const reason = new Error('lease lost');
        const evaluated: string[] = [];

        await expect(
          service.matchJobs(
            USER_ID,
            ['job-1', 'job-2', 'job-3'].map((id) => createJob({ id })),
            {
              signal: controller.signal,
              onJobEvaluated: ({ job }) => {
                evaluated.push(job.id);
                controller.abort(reason);
              },
            },
          ),
        ).rejects.toBe(reason);

        expect(evaluated).toEqual(['job-1']);
        expect(
          mockExtractor.extractRequirementsWithUsage,
        ).toHaveBeenCalledTimes(1);
        expect(mockJudge.judge).toHaveBeenCalledTimes(1);
      });
    });

    it('lets jobs already in flight finish before rejecting', async () => {
      await withConcurrency('2', async () => {
        const controller = new AbortController();
        let releaseSlow!: () => void;
        const slowGate = new Promise<void>((resolve) => {
          releaseSlow = resolve;
        });
        mockExtractor.extractRequirementsWithUsage.mockImplementation(
          async (job: JobListing) => {
            if (job.id === 'slow') await slowGate;
            return extraction();
          },
        );
        const evaluated: string[] = [];

        const match = service.matchJobs(
          USER_ID,
          ['slow', 'quick', 'never'].map((id) => createJob({ id })),
          {
            signal: controller.signal,
            onJobEvaluated: ({ job }) => {
              evaluated.push(job.id);
              if (job.id === 'quick') {
                controller.abort();
                releaseSlow();
              }
            },
          },
        );

        await expect(match).rejects.toThrow();
        expect(evaluated).toEqual(['quick', 'slow']);
        expect(
          mockExtractor.extractRequirementsWithUsage.mock.calls.map(
            ([job]: [JobListing]) => job.id,
          ),
        ).toEqual(['slow', 'quick']);
      });
    });

    it('reports the tokens of an extraction aborted after a call of it returned, as the judge keeps a first reply', async () => {
      await withConcurrency('2', async () => {
        const controller = new AbortController();
        const reason = new Error('balance stop');
        const firstReply: TokenUsage = {
          promptTokens: 1000,
          completionTokens: 15,
          model: 'quality-model',
        };
        mockExtractor.extractRequirementsWithUsage.mockImplementation(
          (job: JobListing, options: { signal: AbortSignal }) =>
            job.id === 'retrying'
              ? new Promise((_resolve, reject) =>
                  options.signal.addEventListener('abort', () =>
                    reject(new ExtractionAbortedError(firstReply, reason)),
                  ),
                )
              : Promise.resolve(extraction()),
        );
        const events: JobEvaluatedEvent[] = [];

        await expect(
          service.matchJobs(
            USER_ID,
            ['retrying', 'quick'].map((id) => createJob({ id })),
            {
              signal: controller.signal,
              onJobEvaluated: (event) => {
                events.push(event);
                if (event.job.id === 'quick') controller.abort(reason);
              },
            },
          ),
        ).rejects.toBe(reason);

        expect(events.map((event) => event.job.id)).toEqual([
          'quick',
          'retrying',
        ]);
        expect(events[1]).toMatchObject({ score: null, usage: [firstReply] });
        expect(mockJudge.judge).toHaveBeenCalledTimes(1);
      });
    });

    it('logs the calls the stop aborted in flight at debug, with no stack, not as errors', async () => {
      await withConcurrency('3', async () => {
        const controller = new AbortController();
        const reason = new Error('balance stop');
        /** A call that answers only once `signal` aborts, rejecting then. */
        const hung = (signal: AbortSignal) =>
          new Promise<never>((_resolve, reject) =>
            signal.addEventListener('abort', () =>
              reject(signal.reason as Error),
            ),
          );
        mockExtractor.extractRequirementsWithUsage.mockImplementation(
          (job: JobListing, options: { signal: AbortSignal }) =>
            job.id === 'extracting'
              ? hung(options.signal)
              : Promise.resolve(extraction()),
        );
        mockJudge.judge.mockImplementation(
          (
            _profile: string,
            job: JobListing,
            requirements: ExtractedRequirements,
            _priority: string,
            signal: AbortSignal,
          ): Promise<JudgeOutcome> =>
            job.id === 'judging'
              ? hung(signal)
              : Promise.resolve({
                  score: fakeJudged(requirements),
                  usage: [judgeUsage],
                }),
        );

        await expect(
          service.matchJobs(
            USER_ID,
            ['extracting', 'judging', 'quick'].map((id) => createJob({ id })),
            {
              signal: controller.signal,
              onJobEvaluated: async ({ job }) => {
                if (job.id !== 'quick') return;
                // Every call of the other two is in flight by now.
                await new Promise((resolve) => setImmediate(resolve));
                controller.abort(reason);
              },
            },
          ),
        ).rejects.toBe(reason);

        expect(mockLogger.error).not.toHaveBeenCalled();
        expect(mockLogger.debug).toHaveBeenCalledWith(
          expect.stringMatching(
            /Failed to extract requirements for job .*extracting.*aborted, the match stopped \(balance stop\)/,
          ),
        );
        expect(mockLogger.debug).toHaveBeenCalledWith(
          expect.stringMatching(
            /Failed to judge job .*judging.*aborted, the match stopped \(balance stop\)/,
          ),
        );
      });
    });

    it('passes the signal to every extraction and judge call, so their model calls abort with it', async () => {
      const controller = new AbortController();
      const jobs = ['job-1', 'job-2'].map((id) => createJob({ id }));

      await service.matchJobs(USER_ID, jobs, { signal: controller.signal });

      expect(
        mockExtractor.extractRequirementsWithUsage.mock.calls.map(
          ([, options]: [JobListing, { signal?: AbortSignal }]) =>
            options.signal,
        ),
      ).toEqual([controller.signal, controller.signal]);
      expect(
        mockJudge.judge.mock.calls.map((call: unknown[]) => call[4]),
      ).toEqual([controller.signal, controller.signal]);
    });

    it('returns the normal result when the signal is never aborted', async () => {
      const jobs = ['job-1', 'job-2'].map((id) => createJob({ id }));
      const without = await service.matchJobs(USER_ID, jobs);

      const withSignal = await service.matchJobs(USER_ID, jobs, {
        signal: new AbortController().signal,
      });

      expect(withSignal).toStrictEqual(without);
    });
  });

  describe('model call timeout', () => {
    /** A judge reply for the two must-haves of `createRequirements`. */
    const VERDICT = JSON.stringify({
      requirements: [
        { id: 'r1', met: true, evidence: 'Built UIs in React.' },
        { id: 'r2', met: true, evidence: 'Typed them in TypeScript.' },
      ],
      experience: {
        verdict: 'meets',
        candidateYears: 6,
        candidateLevel: 'senior',
        note: 'Senior.',
      },
      role: { verdict: 'match', note: 'Frontend work.' },
      overall: 80,
      reason: 'A good match.',
    });

    afterEach(() => jest.restoreAllMocks());

    it('ends the job whose judge call hung once its timeout fires, scoring the rest of the match', async () => {
      const timers: AbortController[] = [];
      jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
        const timer = new AbortController();
        timers.push(timer);
        return timer.signal;
      });
      let hungSignal: AbortSignal | undefined;
      const invoke = jest.fn(
        (
          messages: Array<{ content: string }>,
          options: { signal: AbortSignal },
        ) => {
          if (!messages[1].content.includes('Title: Hung Role')) {
            return Promise.resolve({
              content: VERDICT,
              usage_metadata: { input_tokens: 3000, output_tokens: 600 },
            });
          }
          hungSignal = options.signal;
          return new Promise((_resolve, reject) =>
            options.signal.addEventListener('abort', () =>
              reject(options.signal.reason as Error),
            ),
          );
        },
      );
      const realJudge = new MatchJudgeService(
        {
          getChatModel: jest.fn(() => ({ invoke, model: 'fast-model' })),
        } as unknown as LlmProxyService,
        mockLogger as unknown as LoggerService,
      );
      const matching = new MatchingService(
        mockProfileVersion as unknown as ProfileVersionService,
        mockExtractor as unknown as RequirementExtractorService,
        mockLogger as unknown as LoggerService,
        realJudge,
      );

      const match = matching.matchJobs(USER_ID, [
        createJob({ id: 'ok' }),
        createJob({ id: 'hung', title: 'Hung Role' }),
      ]);
      while (!hungSignal) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      // Its call alone times out; the other one answered.
      const timer = timers.find((t) => t.signal === hungSignal)!;
      timer.abort(new DOMException('timed out', 'TimeoutError'));
      const result = await match;

      expect(result.matches.map((score) => score.jobId)).toEqual(['ok']);
      expect(result.failed.map((job) => job.id)).toEqual(['hung']);
      // The call that timed out reports no tokens.
      expect(result.usage).toEqual([
        { model: 'fast-model', promptTokens: 3000, completionTokens: 600 },
      ]);
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to judge job .*hung.*timed out/),
        expect.anything(),
      );
    });
  });

  describe('readProfile', () => {
    it('reads the profile the models would read now, with its fingerprint and size, making no call', async () => {
      const items = [...skillItems('React'), experienceSection()];
      mockProfileVersion.getActiveProfile.mockResolvedValue(items);

      const profile = await service.readProfile(USER_ID);

      expect(profile).toEqual({
        input: buildProfileInput([items[1], items[0]]),
        fingerprint: profileFingerprint(items.map((item) => item.id)),
        items: 2,
        hasSearchSignal: true,
      });
      expect(mockJudge.judge).not.toHaveBeenCalled();
      expect(mockExtractor.extractRequirementsWithUsage).not.toHaveBeenCalled();
    });

    it('has nothing to build searches from with no experience, skills or about-me text', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        profileItem(SectionType.EDUCATION, { degree_name: 'BSc Physics' }),
        profileItem(SectionType.ABOUT_ME, { name: 'Ada', email: 'a@b.c' }),
      ]);

      expect((await service.readProfile(USER_ID)).hasSearchSignal).toBe(false);
    });
  });
});
