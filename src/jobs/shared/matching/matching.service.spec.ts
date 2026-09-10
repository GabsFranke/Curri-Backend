import { Test, TestingModule } from '@nestjs/testing';
import { SectionType, ProfileItemStatus, CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';
import { MatchingService } from './matching.service';
import { SkillMatcherService } from './skill-matcher.service';
import { MATCH_WEIGHTS } from './matching.types';
import { RequirementExtractorService } from '../extraction/requirement-extractor.service';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../logger/logger.service';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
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

const skillsSection = (categoryName: string, skills: string[]) =>
  profileItem(SectionType.SKILLS, {
    category_name: categoryName,
    skill_list: skills,
  });

const experienceSection = (overrides: Record<string, unknown> = {}) =>
  profileItem(SectionType.EXPERIENCE, {
    job_title: 'Senior Software Engineer',
    company_name: 'Acme Payments',
    start_date: '2018-01',
    end_date: 'Present',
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

describe('MatchingService', () => {
  let service: MatchingService;
  let mockProfileVersion: { getActiveProfile: jest.Mock };
  let mockExtractor: { extractRequirements: jest.Mock };
  let mockLlmProxy: { getChatModel: jest.Mock };
  let mockInvoke: jest.Mock;

  beforeEach(async () => {
    itemCounter = 0;

    mockProfileVersion = { getActiveProfile: jest.fn().mockResolvedValue([]) };
    mockExtractor = {
      extractRequirements: jest
        .fn()
        .mockResolvedValue(cached(createRequirements())),
    };

    mockInvoke = jest
      .fn()
      .mockResolvedValue({ content: 'You are a strong fit for this role.' });
    mockLlmProxy = {
      getChatModel: jest.fn().mockReturnValue({ invoke: mockInvoke }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchingService,
        // The real matcher is used so the pipeline is exercised end to end;
        // only I/O boundaries (database, LLM) are stubbed.
        SkillMatcherService,
        { provide: ProfileVersionService, useValue: mockProfileVersion },
        { provide: RequirementExtractorService, useValue: mockExtractor },
        { provide: LlmProxyService, useValue: mockLlmProxy },
        {
          provide: LoggerService,
          useValue: {
            log: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
            debug: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<MatchingService>(MatchingService);
  });

  describe('MATCH_WEIGHTS', () => {
    it('sums to exactly 1 so overall stays a true percentage', () => {
      const total = Object.values(MATCH_WEIGHTS).reduce((a, b) => a + b, 0);
      expect(total).toBeCloseTo(1, 10);
    });

    it('matches the weighting defined in the design', () => {
      expect(MATCH_WEIGHTS).toEqual({
        mustHaveSkills: 0.5,
        niceToHaveSkills: 0.15,
        experience: 0.15,
        domain: 0.1,
        roleFit: 0.1,
      });
    });
  });

  describe('matchJobs', () => {
    it('returns an empty array without touching the profile when given no jobs', async () => {
      await expect(service.matchJobs(USER_ID, [])).resolves.toEqual([]);
      expect(mockProfileVersion.getActiveProfile).not.toHaveBeenCalled();
    });

    it('returns one decomposable score per job, sorted by overall descending', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React', 'TypeScript']),
        experienceSection(),
      ]);

      // Each job asks for a different number of skills the candidate has,
      // so the resulting overalls are distinct and the ordering is meaningful.
      const requirementsByJob: Record<string, ExtractedRequirements> = {
        'job-1': createRequirements({
          mustHaveSkills: ['React', 'TypeScript'],
        }),
        'job-2': createRequirements({ mustHaveSkills: ['React', 'Rust'] }),
        'job-3': createRequirements({ mustHaveSkills: ['Rust', 'Haskell'] }),
        'job-4': createRequirements({ mustHaveSkills: ['TypeScript'] }),
        'job-5': createRequirements({
          mustHaveSkills: ['React', 'Go', 'Rust'],
        }),
      };

      mockExtractor.extractRequirements.mockImplementation((job: JobListing) =>
        Promise.resolve(cached(requirementsByJob[job.id])),
      );

      const jobs = Object.keys(requirementsByJob).map((id) =>
        createJob({ id, title: `Job ${id}` }),
      );

      const results = await service.matchJobs(USER_ID, jobs);

      expect(results).toHaveLength(5);

      const overalls = results.map((r) => r.overall);
      expect([...overalls].sort((a, b) => b - a)).toEqual(overalls);

      for (const result of results) {
        expect(result).toEqual(
          expect.objectContaining({
            jobId: expect.any(String),
            jobTitle: expect.any(String),
            company: expect.any(String),
            mustHaveSkills: expect.any(Number),
            niceToHaveSkills: expect.any(Number),
            experience: expect.any(Number),
            domain: expect.any(Number),
            roleFit: expect.any(Number),
            overall: expect.any(Number),
            fitInsight: expect.any(String),
            matchedMustHaveSkills: expect.any(Array),
            missingMustHaveSkills: expect.any(Array),
          }),
        );
      }
    });

    it('reads the profile once for the whole batch', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React']),
      ]);

      await service.matchJobs(USER_ID, [
        createJob({ id: 'a' }),
        createJob({ id: 'b' }),
        createJob({ id: 'c' }),
      ]);

      expect(mockProfileVersion.getActiveProfile).toHaveBeenCalledTimes(1);
      expect(mockProfileVersion.getActiveProfile).toHaveBeenCalledWith(USER_ID);
    });

    it('combines sub-scores using the documented weights', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React', 'TypeScript']),
      ]);

      mockExtractor.extractRequirements.mockResolvedValue(
        cached(
          createRequirements({
            mustHaveSkills: ['React', 'TypeScript'], // 100
            niceToHaveSkills: ['Python', 'Go'], //   0
            minYearsExperience: 0, //               100 (no requirement)
            domain: '', //                          100 (no requirement)
            roleCategory: '', //                    100 (no requirement)
          }),
        ),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.mustHaveSkills).toBe(100);
      expect(result.niceToHaveSkills).toBe(0);
      expect(result.experience).toBe(100);
      expect(result.domain).toBe(100);
      expect(result.roleFit).toBe(100);

      // 100*.50 + 0*.15 + 100*.15 + 100*.10 + 100*.10 = 85
      expect(result.overall).toBe(85);
    });

    it('reports matched and missing skills alongside the score', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React']),
      ]);

      mockExtractor.extractRequirements.mockResolvedValue(
        cached(
          createRequirements({
            mustHaveSkills: ['React', 'Kubernetes'],
            niceToHaveSkills: ['Terraform'],
          }),
        ),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.matchedMustHaveSkills).toEqual(['React']);
      expect(result.missingMustHaveSkills).toEqual(['Kubernetes']);
      expect(result.matchedNiceToHaveSkills).toEqual([]);
      expect(result.missingNiceToHaveSkills).toEqual(['Terraform']);
      expect(result.mustHaveSkills).toBe(50);
    });

    it('generates a fit insight for every job using the fast model', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React']),
      ]);

      const results = await service.matchJobs(USER_ID, [
        createJob({ id: 'a' }),
        createJob({ id: 'b' }),
      ]);

      expect(results).toHaveLength(2);
      for (const result of results) {
        expect(result.fitInsight).toBe('You are a strong fit for this role.');
      }
      expect(mockLlmProxy.getChatModel).toHaveBeenCalledWith('fast');
    });

    it('truncates a multi-sentence insight down to one sentence', async () => {
      mockInvoke.mockResolvedValue({
        content: 'You match well here. But there is a second sentence.',
      });

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.fitInsight).toBe('You match well here.');
    });

    it('flattens LangChain array content blocks into the insight', async () => {
      mockInvoke.mockResolvedValue({
        content: [
          { type: 'text', text: 'You bring the ' },
          { type: 'text', text: 'exact stack they need.' },
        ],
      });

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.fitInsight).toBe('You bring the exact stack they need.');
    });

    it('falls back to a deterministic insight when the model fails', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React']),
      ]);
      mockInvoke.mockRejectedValue(new Error('model unavailable'));

      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ mustHaveSkills: ['React', 'Kubernetes'] })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      // The match itself must survive an insight outage.
      expect(result.mustHaveSkills).toBe(50);
      expect(result.fitInsight).toContain('1 of 2 required skills');
      expect(result.fitInsight).toContain('Kubernetes');
    });

    it('omits a job whose requirements cannot be extracted, keeping the rest', async () => {
      mockExtractor.extractRequirements.mockImplementation((job: JobListing) =>
        job.id === 'broken'
          ? Promise.reject(new Error('extraction failed'))
          : Promise.resolve(cached(createRequirements())),
      );

      const results = await service.matchJobs(USER_ID, [
        createJob({ id: 'ok-1' }),
        createJob({ id: 'broken' }),
        createJob({ id: 'ok-2' }),
      ]);

      expect(results).toHaveLength(2);
      expect(results.map((r) => r.jobId).sort()).toEqual(['ok-1', 'ok-2']);
    });
  });

  describe('experience sub-score', () => {
    const withExperienceRequirement = async (minYears: number) => {
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ minYearsExperience: minYears })),
      );
      const [result] = await service.matchJobs(USER_ID, [createJob()]);
      return result.experience;
    };

    beforeEach(() => {
      // Exactly four years of recorded experience.
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({ start_date: '2020-01', end_date: '2024-01' }),
      ]);
    });

    it('scores 100 when the job states no experience requirement', async () => {
      await expect(withExperienceRequirement(0)).resolves.toBe(100);
    });

    it('scores 100 when the candidate meets or exceeds the minimum', async () => {
      await expect(withExperienceRequirement(4)).resolves.toBe(100);
      // Exceeding the bar is not extra credit — a senior candidate should not
      // be ranked above the ceiling for a junior posting.
      await expect(withExperienceRequirement(2)).resolves.toBe(100);
    });

    it('scales linearly when the candidate falls short', async () => {
      await expect(withExperienceRequirement(8)).resolves.toBe(50);
      await expect(withExperienceRequirement(16)).resolves.toBe(25);
    });
  });

  describe('domain sub-score', () => {
    it('is neutral when the job names no domain', async () => {
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ domain: '' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.domain).toBe(100);
    });

    it('matches a domain present in the candidate experience text', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({
          description: 'Built payment rails for fintech customers.',
        }),
      ]);
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ domain: 'fintech' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.domain).toBe(100);
    });

    it('scores 0 for a domain absent from the candidate history', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({
          company_name: 'Acme',
          description: 'Built payment rails.',
        }),
      ]);
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ domain: 'aerospace' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.domain).toBe(0);
    });
  });

  describe('role fit sub-score', () => {
    it('is neutral when the job names no role category', async () => {
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ roleCategory: '' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.roleFit).toBe(100);
    });

    it('matches "Engineering" against an engineer job title', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({ job_title: 'Senior Software Engineer' }),
      ]);
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ roleCategory: 'Engineering' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.roleFit).toBe(100);
    });

    it('scores 0 when the candidate has no role title at all', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([]);
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ roleCategory: 'Engineering' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.roleFit).toBe(0);
    });

    it('scores an unrelated role category as a mismatch', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({ job_title: 'Senior Software Engineer' }),
      ]);
      mockExtractor.extractRequirements.mockResolvedValue(
        cached(createRequirements({ roleCategory: 'Nursing' })),
      );

      const [result] = await service.matchJobs(USER_ID, [createJob()]);

      expect(result.roleFit).toBe(0);
    });
  });

  describe('buildUserProfile', () => {
    it('flattens and de-duplicates skills across categories', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        skillsSection('Frontend', ['React', 'TypeScript']),
        skillsSection('Backend', ['Node.js', 'typescript']),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      // "typescript" is a case variant of an existing skill and must not repeat.
      expect(profile.skills).toEqual(['React', 'TypeScript', 'Node.js']);
    });

    it('ignores malformed skill payloads without throwing', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        profileItem(SectionType.SKILLS, { category_name: 'Broken' }),
        profileItem(SectionType.SKILLS, { skill_list: 'not-an-array' }),
        profileItem(SectionType.SKILLS, null),
        skillsSection('Frontend', ['React', '  ', 42 as unknown as string]),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.skills).toEqual(['React']);
    });

    it('uses the most recent role as the current title', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        experienceSection({
          job_title: 'Junior Developer',
          start_date: '2015-01',
          end_date: '2018-01',
        }),
        experienceSection({
          job_title: 'Staff Engineer',
          start_date: '2018-01',
          end_date: 'Present',
        }),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.currentRoleTitle).toBe('Staff Engineer');
    });

    it('falls back to the ABOUT_ME target title when there is no employment history', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([
        profileItem(SectionType.ABOUT_ME, {
          full_name: 'Ada Lovelace',
          target_job_title: 'Machine Learning Engineer',
        }),
      ]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile.currentRoleTitle).toBe('Machine Learning Engineer');
    });

    it('returns an empty profile for a user with no profile items', async () => {
      mockProfileVersion.getActiveProfile.mockResolvedValue([]);

      const profile = await service.buildUserProfile(USER_ID);

      expect(profile).toEqual({
        skills: [],
        yearsOfExperience: 0,
        currentRoleTitle: null,
        domainKeywords: [],
      });
    });
  });
});
