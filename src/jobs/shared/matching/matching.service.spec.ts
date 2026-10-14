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

  it('defaults to 2 so a low Bedrock quota is not flooded', () => {
    expect(DEFAULT_MATCH_CONCURRENCY).toBe(2);
  });
});
import {
  JobEvaluatedEvent,
  MAX_JOBS_PER_MATCH,
  UserMatchProfile,
} from './matching.types';
import {
  type BatchReading,
  ScoreV3Service,
  type V3Reading,
} from './score-v3.service';
import { MATCH_SCORE_VERSION, type MatchV3Score } from './score-v3.util';
import {
  RequirementExtraction,
  RequirementExtractorService,
} from '../extraction/requirement-extractor.service';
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
): ProfileItemVersion => ({
  id: `item-${++itemCounter}`,
  auth0_user_id: USER_ID,
  canonical_id: `canonical-${itemCounter}`,
  section_type: sectionType,
  version: 1,
  parent_id: null,
  status: ProfileItemStatus.ACTIVE,
  created_by: CreatorType.USER,
  created_at: new Date('2026-01-01'),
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

/** A reading of the profile, as `ScoreV3Service.readingFor` loads it. */
const READING: V3Reading = {
  readingId: 'reading-1',
  basedOnSkillsOnly: false,
  fingerprint: 'fingerprint-of-reading',
  reading: {
    skills: [],
    roleStrengths: {},
    seniority: 'mid',
    statedYears: null,
  },
  items: [],
};

/** A fallback reading built from the SKILLS section. */
const FALLBACK: V3Reading = {
  readingId: null,
  basedOnSkillsOnly: true,
  fingerprint: null,
  reading: {
    skills: [],
    roleStrengths: {},
    seniority: null,
    statedYears: null,
  },
  items: [],
};

/** Tokens of a reading call made while a batch waited. */
const readingCallUsage: TokenUsage = {
  promptTokens: 3000,
  completionTokens: 2500,
  model: 'quality-model',
};

/**
 * A stand-in for `ScoreV3Service.score`: every must-have met, and the more
 * must-haves a job lists the lower its overall, so each job of a batch can
 * get its own.
 */
const fakeScore = (
  reading: V3Reading,
  requirements: ExtractedRequirements,
): MatchV3Score => ({
  version: MATCH_SCORE_VERSION,
  readingId: reading.readingId,
  threshold: 0.5,
  overall: 100 - 10 * requirements.mustHaveSkills.length,
  parts: { must: 100, nice: null, experience: null, role: null },
  requirements: requirements.mustHaveSkills.map((text) => ({
    text,
    kind: 'must',
    core: false,
    verdict: 'met',
    via: 'exact',
    similarity: null,
    evidence: null,
  })),
  experience: {
    years: 0,
    statedYears: null,
    datedYears: 0,
    level: reading.reading.seniority,
    minYears: 0,
    jobLevel: 'mid',
  },
  role: { category: null, strength: null, levelFit: 1 },
  summary: `You meet all ${requirements.mustHaveSkills.length} must-haves.`,
  basedOnSkillsOnly: reading.basedOnSkillsOnly,
});

describe('MatchingService', () => {
  let service: MatchingService;
  let mockProfileVersion: { getActiveProfile: jest.Mock };
  let mockExtractor: { extractRequirementsWithUsage: jest.Mock };
  let mockLogger: Record<'log' | 'error' | 'warn' | 'debug', jest.Mock>;
  let mockScoreV3: {
    readingFor: jest.Mock;
    fallbackReading: jest.Mock;
    score: jest.Mock;
  };

  /** Give each job id its own extractor result. */
  const extractionsById = (byId: Record<string, RequirementExtraction>) =>
    mockExtractor.extractRequirementsWithUsage.mockImplementation(
      (job: JobListing) => Promise.resolve(byId[job.id]),
    );

  /** What `readingFor` answers. */
  const readingFound = (
    reading: V3Reading | null,
    usage: TokenUsage | null = null,
  ): BatchReading => ({ reading, usage });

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

    mockScoreV3 = {
      readingFor: jest.fn().mockResolvedValue(readingFound(READING)),
      fallbackReading: jest.fn().mockResolvedValue(FALLBACK),
      score: jest
        .fn()
        .mockImplementation(
          (
            reading: V3Reading,
            profile: UserMatchProfile,
            requirements: ExtractedRequirements,
          ) => Promise.resolve(fakeScore(reading, requirements)),
        ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchingService,
        { provide: ProfileVersionService, useValue: mockProfileVersion },
        { provide: RequirementExtractorService, useValue: mockExtractor },
        { provide: LoggerService, useValue: mockLogger },
        { provide: ScoreV3Service, useValue: mockScoreV3 },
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
        readingUsage: null,
        cachedJobs: 0,
        extractedJobs: 0,
      });
      expect(mockProfileVersion.getActiveProfile).not.toHaveBeenCalled();
      expect(mockScoreV3.readingFor).not.toHaveBeenCalled();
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
      expect(mockScoreV3.readingFor).not.toHaveBeenCalled();
    });

    it(`accepts exactly ${MAX_JOBS_PER_MATCH} jobs`, async () => {
      const jobs = Array.from({ length: MAX_JOBS_PER_MATCH }, (_, i) =>
        createJob({ id: `job-${i}` }),
      );

      const result = await service.matchJobs(USER_ID, jobs);

      expect(result.matches).toHaveLength(MAX_JOBS_PER_MATCH);
    });

    it('returns one score per job with its listing, sorted by overall descending', async () => {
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
        ...fakeScore(READING, createRequirements({ mustHaveSkills: ['Rust'] })),
        jobId: 'job-3',
        source: 'jsearch',
        jobTitle: 'Job job-3',
        company: 'Company job-3',
        readingFingerprint: 'fingerprint-of-reading',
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
      mockScoreV3.readingFor.mockResolvedValue(readingFound(null));

      await service.matchJobs(USER_ID, [createJob()]);

      const logged = Object.values(mockLogger)
        .flatMap((fn) => fn.mock.calls)
        .map((args) => args.map(String).join(' '));
      expect(logged.some((line) => line.includes(USER_ID))).toBe(true);
      expect(logged.filter((line) => line.includes('Quantum'))).toEqual([]);
    });

    it('reads the profile and the reading once for the whole batch', async () => {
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
      expect(mockScoreV3.readingFor).toHaveBeenCalledTimes(1);
      expect(mockScoreV3.score).toHaveBeenCalledTimes(3);
    });

    it("scores each job with the batch's reading, the profile and the job's requirements", async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        ...skillItems('React', 'TypeScript'),
        experienceSection(),
      ]);
      const requirements = createRequirements({
        mustHaveSkills: ['React', 'Kubernetes'],
        niceToHaveSkills: ['Terraform'],
      });
      mockExtractor.extractRequirementsWithUsage.mockResolvedValue(
        extraction(requirements),
      );

      await service.matchJobs(USER_ID, [createJob()]);

      expect(mockScoreV3.score).toHaveBeenCalledWith(
        READING,
        expect.objectContaining({
          skills: ['React', 'TypeScript'],
          roleTitles: ['Senior Software Engineer'],
        }),
        requirements,
      );
      expect(mockScoreV3.fallbackReading).not.toHaveBeenCalled();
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

    it('never scores a keyword-fallback extraction but still reports its usage', async () => {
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
      expect(result.usage).toEqual([failedCallUsage]);
      expect(result.cachedJobs).toBe(1);
      expect(result.extractedJobs).toBe(0);
      expect(mockScoreV3.score).toHaveBeenCalledTimes(1);
    });

    it('puts a job whose scoring fails into failed, logging it and keeping its usage', async () => {
      const extractionUsage: TokenUsage = {
        promptTokens: 1000,
        completionTokens: 100,
        model: 'quality-model',
      };
      extractionsById({
        ok: extraction(),
        unscorable: extraction(createRequirements(), {
          fromCache: false,
          usage: extractionUsage,
        }),
      });
      mockScoreV3.score.mockImplementation(
        (
          reading: V3Reading,
          profile: UserMatchProfile,
          requirements: ExtractedRequirements,
        ) =>
          mockScoreV3.score.mock.calls.length === 2
            ? Promise.reject(new Error('embeddings down'))
            : Promise.resolve(fakeScore(reading, requirements)),
      );
      const previous = process.env.JOBS_MATCH_CONCURRENCY;
      process.env.JOBS_MATCH_CONCURRENCY = '1';
      try {
        const result = await service.matchJobs(USER_ID, [
          createJob({ id: 'ok' }),
          createJob({ id: 'unscorable' }),
        ]);

        expect(result.matches.map((r) => r.jobId)).toEqual(['ok']);
        expect(result.failed.map((job) => job.id)).toEqual(['unscorable']);
        expect(result.usage).toEqual([extractionUsage]);
        expect(mockLogger.error).toHaveBeenCalledWith(
          expect.stringMatching(
            /Failed to score job .*unscorable.*embeddings down/,
          ),
          expect.anything(),
        );
      } finally {
        if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
        else process.env.JOBS_MATCH_CONCURRENCY = previous;
      }
    });

    it('counts cached and freshly extracted jobs and returns every usage entry', async () => {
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
      // Scoring makes no LLM call: only the extraction's tokens.
      expect(result.usage).toEqual([extractionUsage]);
      expect(result.readingUsage).toBeNull();
    });

    it('passes the batch priority to every extraction, normal by default', async () => {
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
    });

    it('reads only cached requirements, of any age, when the caller asks (a refresh)', async () => {
      await service.matchJobs(USER_ID, [createJob({ id: 'job-1' })], {
        cachedRequirementsOnly: true,
      });

      expect(mockExtractor.extractRequirementsWithUsage).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'job-1' }),
        { priority: 'normal', cachedOnly: true },
      );
    });

    it('bills no extraction of a job in unbilledJobIds, scored or not', async () => {
      const usageOf = (promptTokens: number): TokenUsage => ({
        promptTokens,
        completionTokens: 10,
        model: 'quality-model',
      });
      extractionsById({
        billed: extraction(createRequirements(), {
          fromCache: false,
          usage: usageOf(100),
        }),
        free: extraction(createRequirements(), {
          fromCache: false,
          usage: usageOf(200),
        }),
        'free-fallback': extraction(createRequirements({ confidence: 0 }), {
          fallback: true,
          fromCache: false,
          usage: usageOf(300),
        }),
      });
      const events: JobEvaluatedEvent[] = [];

      const result = await service.matchJobs(
        USER_ID,
        ['billed', 'free', 'free-fallback'].map((id) => createJob({ id })),
        {
          unbilledJobIds: new Set(['free', 'free-fallback']),
          onJobEvaluated: (event) => {
            events.push(event);
          },
        },
      );

      expect(result.usage).toEqual([usageOf(100)]);
      expect(
        Object.fromEntries(events.map((event) => [event.job.id, event.usage])),
      ).toEqual({ billed: usageOf(100), free: null, 'free-fallback': null });
      expect(result.matches.map((match) => match.jobId).sort()).toEqual([
        'billed',
        'free',
      ]);
    });
  });

  describe('the reading', () => {
    it('returns the tokens of the reading call the batch made apart from the jobs', async () => {
      mockScoreV3.readingFor.mockResolvedValue(
        readingFound(READING, readingCallUsage),
      );

      const result = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.readingUsage).toBe(readingCallUsage);
      expect(result.usage).toEqual([]);
    });

    it('scores with a fallback reading built from the profile when there is no reading', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue(
        skillItems('React', 'TypeScript'),
      );
      mockScoreV3.readingFor.mockResolvedValue(readingFound(null));

      const { matches, readingUsage } = await service.matchJobs(USER_ID, [
        createJob(),
      ]);

      expect(mockScoreV3.fallbackReading).toHaveBeenCalledTimes(1);
      expect(mockScoreV3.fallbackReading).toHaveBeenCalledWith(
        expect.objectContaining({ skills: ['React', 'TypeScript'] }),
      );
      expect(mockScoreV3.score).toHaveBeenCalledWith(
        FALLBACK,
        expect.anything(),
        expect.anything(),
      );
      expect(matches[0]).toMatchObject({
        readingId: null,
        basedOnSkillsOnly: true,
        readingFingerprint: null,
      });
      expect(readingUsage).toBeNull();
      expect(mockLogger.log).toHaveBeenCalledWith(
        `Scoring user ${USER_ID} with a fallback reading of 2 listed skills`,
      );
    });

    it('still bills a reading call that failed, and scores with the fallback', async () => {
      mockScoreV3.readingFor.mockResolvedValue(
        readingFound(null, readingCallUsage),
      );

      const result = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.matches[0].basedOnSkillsOnly).toBe(true);
      expect(result.readingUsage).toBe(readingCallUsage);
    });

    it('scores with the fallback and logs when the reading cannot be loaded', async () => {
      mockScoreV3.readingFor.mockRejectedValue(new Error('database down'));

      const result = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].basedOnSkillsOnly).toBe(true);
      expect(result.failed).toEqual([]);
      expect(result.readingUsage).toBeNull();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /profile reading .* could not be loaded: database down/,
        ),
      );
    });

    it('never waits without a deadline: the stored reading is only loaded', async () => {
      await service.matchJobs(USER_ID, [createJob()]);

      expect(mockScoreV3.readingFor.mock.calls).toEqual([[USER_ID]]);
    });

    it("passes the run's deadline, and stops the wait once the batch is evaluated", async () => {
      const deadline = Date.now() + 60_000;

      await service.matchJobs(USER_ID, [createJob()], {
        readingDeadline: deadline,
      });

      const [userId, wait] = mockScoreV3.readingFor.mock.calls[0] as [
        string,
        { deadline: number; signal: AbortSignal; claim: boolean },
      ];
      expect(userId).toBe(USER_ID);
      expect(wait.deadline).toBe(deadline);
      expect(wait.claim).toBe(true);
      expect(wait.signal.aborted).toBe(true);
    });

    it('only waits for a reading under way when the run may not make one', async () => {
      await service.matchJobs(USER_ID, [createJob()], {
        readingDeadline: Date.now() + 60_000,
        readingPollOnly: true,
      });

      expect(mockScoreV3.readingFor).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ claim: false }),
      );
    });

    it('scores with the reading that arrives during the wait', async () => {
      jest.useFakeTimers();
      try {
        // The reading arrives 5 s after the batch started.
        mockScoreV3.readingFor.mockReturnValue(
          new Promise((resolve) =>
            setTimeout(
              () => resolve(readingFound(READING, readingCallUsage)),
              5_000,
            ),
          ),
        );
        let settled = false;

        const match = service
          .matchJobs(USER_ID, [createJob()], {
            readingDeadline: Date.now() + 60_000,
          })
          .then((result) => {
            settled = true;
            return result;
          });
        await jest.advanceTimersByTimeAsync(4_999);
        expect(settled).toBe(false);
        expect(mockScoreV3.score).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        const result = await match;

        expect(result.matches[0]).toMatchObject({
          readingId: 'reading-1',
          basedOnSkillsOnly: false,
          readingFingerprint: 'fingerprint-of-reading',
        });
        expect(result.readingUsage).toBe(readingCallUsage);
        expect(mockScoreV3.fallbackReading).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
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

    it('reports each job once with its final score, usage and cache flag', async () => {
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
        usage: null,
        fromCache: true,
      });
      expect(eventOf('extracted')).toStrictEqual({
        job: jobs[1],
        score: finalOf('extracted'),
        usage: extractionUsage,
        fromCache: false,
      });
      expect(eventOf('fallback')).toStrictEqual({
        job: jobs[2],
        score: null,
        usage: fallbackUsage,
        fromCache: false,
      });
      expect(eventOf('broken')).toStrictEqual({
        job: jobs[3],
        score: null,
        usage: null,
        fromCache: false,
      });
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

    it('stops extracting and stops the wait for the reading once aborted', async () => {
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
              readingDeadline: Date.now() + 60_000,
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
        const [, wait] = mockScoreV3.readingFor.mock.calls[0] as [
          string,
          { signal: AbortSignal },
        ];
        expect(wait.signal.aborted).toBe(true);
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

    it('returns the normal result when the signal is never aborted', async () => {
      const jobs = ['job-1', 'job-2'].map((id) => createJob({ id }));
      const without = await service.matchJobs(USER_ID, jobs);

      const withSignal = await service.matchJobs(USER_ID, jobs, {
        signal: new AbortController().signal,
      });

      expect(withSignal).toStrictEqual(without);
    });
  });

  describe('buildUserProfile', () => {
    it('reads skill_name from real-shape SKILLS items', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue(
        skillItems('React', 'TypeScript', 'Node.js'),
      );

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.skills).toEqual(['React', 'TypeScript', 'Node.js']);
    });

    it('de-duplicates skills case-insensitively', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue(
        skillItems('React', 'TypeScript', 'typescript', ' react '),
      );

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.skills).toEqual(['React', 'TypeScript']);
    });

    it('also accepts a categorized skill_list payload', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        ...skillItems('React'),
        profileItem(SectionType.SKILLS, {
          category_name: 'Backend',
          skill_list: ['Node.js', 'react'],
        }),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.skills).toEqual(['React', 'Node.js']);
    });

    it('ignores malformed skill payloads without throwing', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        profileItem(SectionType.SKILLS, { category: 'Broken' }),
        profileItem(SectionType.SKILLS, { skill_name: 42 }),
        profileItem(SectionType.SKILLS, { skill_name: '   ' }),
        profileItem(SectionType.SKILLS, { skill_list: 'not-an-array' }),
        profileItem(SectionType.SKILLS, null),
        profileItem(SectionType.SKILLS, ['React']),
        ...skillItems('React'),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.skills).toEqual(['React']);
    });

    it('uses the most recent role as the current title', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({
          job_title: 'Junior Developer',
          start_date: '2015-01-01',
          end_date: '2018-01-01',
        }),
        experienceSection({
          job_title: 'Staff Engineer',
          start_date: '2018-01-01',
          end_date: 'Present',
        }),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.currentRoleTitle).toBe('Staff Engineer');
    });

    it('lists role titles and employers most recent first, de-duplicated', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({
          job_title: 'Junior Developer',
          company_name: 'Initech',
          start_date: '2012-01-01',
          end_date: '2015-01-01',
        }),
        experienceSection({
          job_title: 'Staff Engineer',
          company_name: 'Globex',
          start_date: '2020-01-01',
          end_date: null,
        }),
        experienceSection({
          job_title: 'Senior Engineer',
          company_name: 'initech',
          start_date: '2015-01-01',
          end_date: '2020-01-01',
        }),
        experienceSection({
          job_title: 'staff engineer',
          company_name: 'Hooli',
          start_date: '2019-01-01',
          end_date: '2019-06-01',
        }),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.roleTitles).toEqual([
        'Staff Engineer',
        'Senior Engineer',
        'Junior Developer',
      ]);
      expect(profile.employers).toEqual(['Globex', 'initech', 'Hooli']);
      expect(profile.currentRoleTitle).toBe('Staff Engineer');
    });

    it('falls back to an ABOUT_ME target title when there is no employment history', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        profileItem(SectionType.ABOUT_ME, {
          name: 'Ada',
          lastName: 'Lovelace',
          target_job_title: 'Machine Learning Engineer',
        }),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.currentRoleTitle).toBe('Machine Learning Engineer');
      expect(profile.roleTitles).toEqual([]);
    });

    it('returns an empty profile for a user with no profile items', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile).toEqual({
        skills: [],
        yearsOfExperience: 0,
        currentRoleTitle: null,
        roleTitles: [],
        employers: [],
        domainKeywords: [],
      });
    });
  });
});
