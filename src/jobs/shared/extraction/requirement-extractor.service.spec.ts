import { Test, TestingModule } from '@nestjs/testing';
import { RequirementExtractorService } from './requirement-extractor.service';
import { JobCacheService } from '../cache/job-cache.service';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import { JobListing } from '../../types/job.types';
import { CachedJobRequirements, ExtractedRequirements, SeniorityLevel } from '../types/job-requirements.types';
import * as crypto from 'crypto';

const createMockJob = (overrides?: Partial<JobListing>): JobListing => ({
  id: 'job-001',
  title: 'Senior Frontend Developer',
  company: 'Tech Corp',
  description:
    'We are looking for a Senior Frontend Developer with 5+ years of experience. ' +
    'Must have strong React and TypeScript skills. Experience with Node.js is a plus. ' +
    'Knowledge of AWS and Docker is nice to have.',
  url: 'https://example.com/jobs/001',
  location: 'San Francisco, CA',
  salaryMin: 150000,
  salaryMax: 200000,
  salaryCurrency: 'USD',
  postedDate: new Date('2026-06-01'),
  source: 'linkedin',
  ...overrides,
});

describe('RequirementExtractorService', () => {
  let service: RequirementExtractorService;
  let cacheService: JobCacheService;
  let mockLlmProxy: { getChatModel: jest.Mock };
  let mockLogger: { log: jest.Mock; error: jest.Mock; warn: jest.Mock; debug: jest.Mock };

  beforeEach(async () => {
    mockLlmProxy = {
      getChatModel: jest.fn(),
    };

    mockLogger = {
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
    };

    const mockPrisma = {
      jobRequirementsCache: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockImplementation((args: { create: Record<string, unknown> }) => {
          return Promise.resolve({
            id: 'cache-001',
            job_hash: args.create.job_hash || 'hash',
            must_have_skills: args.create.must_have_skills || [],
            nice_to_have_skills: args.create.nice_to_have_skills || [],
            min_years_experience: args.create.min_years_experience || 0,
            seniority_level: args.create.seniority_level || 'mid',
            domain: args.create.domain || '',
            role_category: args.create.role_category || '',
            confidence: args.create.confidence || 0,
            extracted_at: new Date(),
            model_used: args.create.model_used || 'test',
            created_at: new Date(),
            updated_at: new Date(),
          });
        }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequirementExtractorService,
        JobCacheService,
        {
          provide: LlmProxyService,
          useValue: mockLlmProxy,
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = module.get<RequirementExtractorService>(RequirementExtractorService);
    cacheService = module.get<JobCacheService>(JobCacheService);

    // Navigate to private field — the cache is Prisma-backed, not in-memory.
    // Tests use fresh cache per test via the module re-initialization.
  });

  describe('hashDescription', () => {
    it('should produce a deterministic SHA-256 hash', () => {
      const desc = 'Test job description';
      const hash1 = (service as any).hashDescription(desc);
      const hash2 = (service as any).hashDescription(desc);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
      expect(hash1).toMatch(/^[a-f0-9]{64}$/);
    });

    it('should produce different hashes for different descriptions', () => {
      const hash1 = (service as any).hashDescription('Description A');
      const hash2 = (service as any).hashDescription('Description B');

      expect(hash1).not.toBe(hash2);
    });

    it('should match Node crypto SHA-256 output', () => {
      const desc = 'Test description';
      const serviceHash = (service as any).hashDescription(desc);
      const expectedHash = crypto
        .createHash('sha256')
        .update(desc.trim().toLowerCase())
        .digest('hex');

      expect(serviceHash).toBe(expectedHash);
    });
  });

  describe('extractRequirements - keyword fallback', () => {
    it('should return CachedJobRequirements with valid structure', async () => {
      const job = createMockJob();
      const result: CachedJobRequirements = await service.extractRequirements(job);

      expect(result.id).toBe('cache-001');
      expect(typeof result.jobHash).toBe('string');
      expect(result.jobHash).toHaveLength(64);
      expect(result.requirements).toBeDefined();
      expect(Array.isArray(result.requirements.mustHaveSkills)).toBe(true);
      expect(Array.isArray(result.requirements.niceToHaveSkills)).toBe(true);
      expect(typeof result.requirements.minYearsExperience).toBe('number');
      expect(typeof result.requirements.seniorityLevel).toBe('string');
      expect(typeof result.requirements.domain).toBe('string');
      expect(typeof result.requirements.roleCategory).toBe('string');
      expect(typeof result.requirements.confidence).toBe('number');
      expect(result.requirements.extractedAt instanceof Date).toBe(true);
      expect(typeof result.requirements.modelUsed).toBe('string');
      expect(result.createdAt instanceof Date).toBe(true);
      expect(result.updatedAt instanceof Date).toBe(true);
    });

    it('should detect years of experience from description', async () => {
      const job = createMockJob({
        description: 'Must have 5 years of experience in software development with Agile.',
      });
      const result = await service.extractRequirements(job);
      expect(result.requirements.minYearsExperience).toBe(5);
    });

    it('should detect skills from description', async () => {
      const job = createMockJob({
        description: 'We need someone skilled in typescript, react, and node.js.',
      });
      const result = await service.extractRequirements(job);
      const skills = result.requirements.mustHaveSkills;
      expect(skills).toContain('typescript');
      expect(skills).toContain('react');
      expect(skills).toContain('node.js');
    });

    it('should extract skills including capitalized tech terms from description', async () => {
      const job = createMockJob({
        title: 'Backend Developer',
        description: 'Experience with Kubernetes and GraphQL required. Must know AWS and docker.',
      });
      const result = await service.extractRequirements(job);

      const allSkills = [...result.requirements.mustHaveSkills, ...result.requirements.niceToHaveSkills];
      // Common tech skills (lowercase match) should be found
      expect(allSkills).toContain('kubernetes');
      expect(allSkills).toContain('graphql');
      expect(allSkills).toContain('aws');
      expect(allSkills).toContain('docker');
    });

    it('should flag extraction as keyword fallback with confidence 0', async () => {
      const job = createMockJob();
      const result = await service.extractRequirements(job);
      expect(result.requirements.confidence).toBe(0);
      expect(result.requirements.modelUsed).toBe('keyword-fallback');
    });

    it('should handle empty description gracefully', async () => {
      const job = createMockJob({ title: 'Position', description: '' });
      const result = await service.extractRequirements(job);

      // With empty description and a title with no tech-skill substrings,
      // only the empty mustHaveSkills should be returned
      expect(result.requirements.niceToHaveSkills).toEqual([]);
      expect(result.requirements.minYearsExperience).toBe(0);
      expect(result.requirements.seniorityLevel).toBe('mid'); // default
      expect(result.requirements.confidence).toBe(0);
    });
  });

  describe('extractRequirements - LLM extraction', () => {
    it('should call LLM and return structured requirements', async () => {
      const mockLlmResponse = {
        content: JSON.stringify({
          mustHaveSkills: ['React', 'TypeScript'],
          niceToHaveSkills: ['Node.js', 'AWS', 'Docker'],
          minYearsExperience: 5,
          seniorityLevel: 'senior',
          domain: 'Healthcare',
          roleCategory: 'Engineering',
          confidence: 0.85,
        }),
      };

      const mockChatModel = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        model: 'test-model',
      };

      mockLlmProxy.getChatModel.mockReturnValue(mockChatModel);

      const job = createMockJob();
      const result = await service.extractRequirements(job);

      expect(mockLlmProxy.getChatModel).toHaveBeenCalledWith('quality');
      expect(result.requirements.mustHaveSkills).toEqual(['React', 'TypeScript']);
      expect(result.requirements.niceToHaveSkills).toEqual(['Node.js', 'AWS', 'Docker']);
      expect(result.requirements.minYearsExperience).toBe(5);
      expect(result.requirements.seniorityLevel).toBe('senior');
      expect(result.requirements.domain).toBe('Healthcare');
      expect(result.requirements.roleCategory).toBe('Engineering');
      expect(result.requirements.confidence).toBe(0.85);
    });

    it('should handle LLM response with code fences', async () => {
      const mockLlmResponse = {
        content: '```json\n' + JSON.stringify({
          mustHaveSkills: ['Python'],
          niceToHaveSkills: ['FastAPI'],
          minYearsExperience: 3,
          seniorityLevel: 'mid',
          domain: 'SaaS',
          roleCategory: 'Engineering',
          confidence: 0.75,
        }) + '\n```',
      };

      const mockChatModel = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        model: 'test-model',
      };

      mockLlmProxy.getChatModel.mockReturnValue(mockChatModel);

      const result = await service.extractRequirements(createMockJob());
      expect(result.requirements.mustHaveSkills).toEqual(['Python']);
      expect(result.requirements.confidence).toBe(0.75);
    });

    it('should fall back to keyword extraction on LLM failure', async () => {
      const mockChatModel = {
        invoke: jest.fn().mockRejectedValue(new Error('LLM service unavailable')),
      };

      mockLlmProxy.getChatModel.mockReturnValue(mockChatModel);

      const job = createMockJob();
      const result = await service.extractRequirements(job);

      // Should succeed with keyword fallback
      expect(result.jobHash).toBeDefined();
      expect(result.requirements.confidence).toBe(0);
      expect(result.requirements.modelUsed).toBe('keyword-fallback');
    });

    it('should fall back on invalid JSON from LLM', async () => {
      const mockChatModel = {
        invoke: jest.fn().mockResolvedValue({ content: 'This is not valid JSON' }),
      };

      mockLlmProxy.getChatModel.mockReturnValue(mockChatModel);

      const job = createMockJob();
      const result = await service.extractRequirements(job);

      expect(result.requirements.confidence).toBe(0); // keyword fallback
    });

    it('should fall back on Zod validation failure', async () => {
      const mockChatModel = {
        invoke: jest.fn().mockResolvedValue({
          content: JSON.stringify({ mustHaveSkills: 'wrong_type', confidence: 2.5 }),
        }),
      };

      mockLlmProxy.getChatModel.mockReturnValue(mockChatModel);

      const job = createMockJob();
      const result = await service.extractRequirements(job);

      // Should fall back to keyword extraction
      expect(result.requirements.confidence).toBe(0);
    });
  });

  describe('inferSeniorityFromTitle', () => {
    it.each([
      ['Chief Technology Officer', 'executive'],
      ['VP of Engineering', 'executive'],
      ['Director of Product', 'executive'],
      ['Lead Engineer', 'lead'],
      ['Principal Architect', 'lead'],
      ['Staff Software Engineer', 'lead'],
      ['Senior Developer', 'senior'],
      ['SR. Engineer', 'senior'],
      ['Mid-Level Developer', 'mid'],
      ['Junior Developer', 'junior'],
      ['Jr. Programmer', 'junior'],
      ['Associate Engineer', 'junior'],
      ['Intern Developer', 'entry'],
      ['Trainee Programmer', 'entry'],
      ['Entry Level Developer', 'entry'],
      ['Software Engineer', 'mid'], // default
    ])('should detect "%s" as "%s"', (title, expected) => {
      const result = (service as any).inferSeniorityFromTitle(title);
      expect(result).toBe(expected);
    });
  });

  describe('extractRequirements - confidence threshold', () => {
    it('should log low confidence warning for extractions below threshold', async () => {
      const mockLlmResponse = {
        content: JSON.stringify({
          mustHaveSkills: ['Some Skill'],
          niceToHaveSkills: [],
          minYearsExperience: 0,
          seniorityLevel: 'mid',
          confidence: 0.3, // below threshold of 0.5
        }),
      };

      const mockChatModel = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        model: 'test-model',
      };

      mockLlmProxy.getChatModel.mockReturnValue(mockChatModel);

      const job = createMockJob();
      await service.extractRequirements(job);

      // Logger should have recorded the low confidence extraction
      expect(mockLogger.log).toHaveBeenCalledWith(
        expect.stringContaining('Low confidence'),
      );
    });
  });

  describe('extractRequirements - descriptionHash consistency', () => {
    it('should produce identical hashes for identical descriptions', async () => {
      const desc = 'Unique job description for testing hash consistency';
      const job1 = createMockJob({ description: desc });
      const job2 = createMockJob({ description: desc });

      const result1 = await service.extractRequirements(job1);
      const result2 = await service.extractRequirements(job2);

      expect(result1.jobHash).toBe(result2.jobHash);
    });

    it('should produce different hashes for different descriptions', async () => {
      const job1 = createMockJob({ description: 'Python Django developer position' });
      const job2 = createMockJob({ description: 'React Native mobile developer' });

      const result1 = await service.extractRequirements(job1);
      const result2 = await service.extractRequirements(job2);

      expect(result1.jobHash).not.toBe(result2.jobHash);
    });
  });
});
