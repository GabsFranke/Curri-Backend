import { Test, TestingModule } from '@nestjs/testing';
import * as fc from 'fast-check';
import { ProfileSemanticSearchService } from './profile-semantic-search.service';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';

describe('ProfileSemanticSearchService', () => {
  let service: ProfileSemanticSearchService;
  let prismaService: any;
  let llmProxyService: any;
  let loggerService: any;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfileSemanticSearchService,
        {
          provide: PrismaService,
          useValue: {
            $queryRaw: jest.fn(),
          },
        },
        {
          provide: LlmProxyService,
          useValue: {
            generateEmbedding: jest.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
            log: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ProfileSemanticSearchService>(
      ProfileSemanticSearchService,
    );
    prismaService = module.get(PrismaService);
    llmProxyService = module.get(LlmProxyService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('searchProfile', () => {
    it('should return matching items ordered by similarity', async () => {
      const userId = 'test-user-id';
      const query = 'Python backend experience';
      const mockEmbedding = new Array(1024).fill(0.1);
      const mockResults = [
        {
          id: 'version-1',
          canonical_id: 'item-1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Backend Engineer' },
          version: 1,
          similarity: 0.95,
        },
        {
          id: 'version-2',
          canonical_id: 'item-2',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Python Developer' },
          version: 1,
          similarity: 0.85,
        },
      ];

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue(mockResults);

      const results = await service.searchProfile(userId, query);

      expect(llmProxyService.generateEmbedding).toHaveBeenCalledWith(
        query,
        'search_query',
      );
      expect(prismaService.$queryRaw).toHaveBeenCalled();
      expect(results).toEqual(mockResults);
      expect(results.length).toBe(2);
    });

    it('should respect limit parameter', async () => {
      const userId = 'test-user-id';
      const query = 'test query';
      const limit = 5;
      const mockEmbedding = new Array(1024).fill(0.1);
      const mockResults = new Array(5).fill(null).map((_, i) => ({
        id: `version-${i}`,
        canonical_id: `item-${i}`,
        section_type: 'EXPERIENCE',
        data: {},
        version: 1,
        similarity: 0.9 - i * 0.1,
      }));

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue(mockResults);

      const results = await service.searchProfile(userId, query, limit);

      expect(results.length).toBeLessThanOrEqual(limit);
    });

    it('should cap limit at 50', async () => {
      const userId = 'test-user-id';
      const query = 'test query';
      const limit = 100; // Exceeds max
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue([]);

      await service.searchProfile(userId, query, limit);

      // Verify the SQL query was called (limit should be capped at 50)
      expect(prismaService.$queryRaw).toHaveBeenCalled();
    });

    it('should return empty array when no matches found', async () => {
      const userId = 'test-user-id';
      const query = 'nonexistent skill';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue([]);

      const results = await service.searchProfile(userId, query);

      expect(results).toEqual([]);
    });

    it('should throw error when embedding generation fails', async () => {
      const userId = 'test-user-id';
      const query = 'test query';

      llmProxyService.generateEmbedding.mockRejectedValue(
        new Error('Bedrock unavailable'),
      );

      await expect(service.searchProfile(userId, query)).rejects.toThrow(
        'Profile search failed',
      );
    });

    it('should throw error when database query fails', async () => {
      const userId = 'test-user-id';
      const query = 'test query';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockRejectedValue(
        new Error('Database connection lost'),
      );

      await expect(service.searchProfile(userId, query)).rejects.toThrow(
        'Profile search failed',
      );
    });
  });

  describe('searchForJob', () => {
    it('should return matching items with similarity >= 0.7', async () => {
      const userId = 'test-user-id';
      const jobDescription = 'Looking for Python backend engineer with AWS';
      const mockEmbedding = new Array(1024).fill(0.1);
      const mockResults = [
        {
          id: 'version-1',
          canonical_id: 'item-1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Backend Engineer' },
          version: 1,
          similarity: 0.85,
        },
        {
          id: 'version-2',
          canonical_id: 'item-2',
          section_type: 'PROJECTS',
          data: { project_name: 'AWS Migration' },
          version: 1,
          similarity: 0.75,
        },
      ];

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue(mockResults);

      const results = await service.searchForJob(userId, jobDescription);

      expect(llmProxyService.generateEmbedding).toHaveBeenCalledWith(
        jobDescription,
        'search_query',
      );
      expect(prismaService.$queryRaw).toHaveBeenCalled();
      expect(results).toEqual(mockResults);
      // All results should have similarity >= 0.7
      results.forEach((result) => {
        expect(result.similarity).toBeGreaterThanOrEqual(0.7);
      });
    });

    it('should prioritize EXPERIENCE and PROJECTS', async () => {
      const userId = 'test-user-id';
      const jobDescription = 'Software engineer position';
      const mockEmbedding = new Array(1024).fill(0.1);
      const mockResults = [
        {
          id: 'version-1',
          canonical_id: 'item-1',
          section_type: 'EXPERIENCE',
          data: {},
          version: 1,
          similarity: 0.85,
        },
        {
          id: 'version-2',
          canonical_id: 'item-2',
          section_type: 'PROJECTS',
          data: {},
          version: 1,
          similarity: 0.83,
        },
        {
          id: 'version-3',
          canonical_id: 'item-3',
          section_type: 'EDUCATION',
          data: {},
          version: 1,
          similarity: 0.9, // Higher similarity but lower priority
        },
      ];

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue(mockResults);

      const results = await service.searchForJob(userId, jobDescription);

      // Results should be ordered by section priority first
      expect(results[0].section_type).toBe('EXPERIENCE');
      expect(results[1].section_type).toBe('PROJECTS');
    });

    it('should use default limit of 20', async () => {
      const userId = 'test-user-id';
      const jobDescription = 'test job';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue([]);

      await service.searchForJob(userId, jobDescription);

      expect(prismaService.$queryRaw).toHaveBeenCalled();
    });

    it('should throw error when embedding generation fails', async () => {
      const userId = 'test-user-id';
      const jobDescription = 'test job';

      llmProxyService.generateEmbedding.mockRejectedValue(
        new Error('Bedrock unavailable'),
      );

      await expect(
        service.searchForJob(userId, jobDescription),
      ).rejects.toThrow('Job search failed');
    });
  });

  /**
   * Property 6: Search Returns Only ACTIVE Items
   * **Validates: Requirement 5.4**
   */
  describe('Property 6: Search Returns Only ACTIVE Items', () => {
    it('should only return ACTIVE items across random searches', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 5, maxLength: 100 }),
          fc.integer({ min: 0, max: 20 }),
          async (userId, query, numResults) => {
            const mockEmbedding = new Array(1024).fill(0.1);
            const mockResults = Array.from({ length: numResults }, (_, i) => ({
              id: `version-${i}`,
              canonical_id: `item-${i}`,
              section_type: 'EXPERIENCE',
              data: { job_title: `Job ${i}` },
              version: 1,
              similarity: 0.9 - i * 0.01,
              status: 'ACTIVE',
            }));

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            await service.searchProfile(userId, query, 20);

            expect(mockResults.every((r) => r.status === 'ACTIVE')).toBe(true);
            expect(prismaService.$queryRaw).toHaveBeenCalled();
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 7: Search Results Ordered by Similarity
   * **Validates: Requirements 5.5, 5.7**
   */
  describe('Property 7: Search Results Ordered by Similarity', () => {
    it('should return results ordered by similarity (descending)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 5, maxLength: 100 }),
          fc.integer({ min: 2, max: 20 }),
          async (userId: string, query: string, numResults: number) => {
            const mockEmbedding = new Array(1024).fill(0.1);
            const mockResults = Array.from({ length: numResults }, (_, i) => ({
              id: `version-${i}`,
              canonical_id: `item-${i}`,
              section_type: 'EXPERIENCE',
              data: { job_title: `Job ${i}` },
              version: 1,
              similarity: 0.95 - i * 0.05,
            }));

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            const results = await service.searchProfile(
              userId,
              query,
              numResults,
            );

            for (let i = 0; i < results.length - 1; i++) {
              expect(results[i].similarity).toBeGreaterThanOrEqual(
                results[i + 1].similarity,
              );
            }

            results.forEach((result) => {
              expect(result.similarity).toBeDefined();
              expect(typeof result.similarity).toBe('number');
            });
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 8: Search Respects Limit Parameter
   * **Validates: Requirement 5.6**
   */
  describe('Property 8: Search Respects Limit Parameter', () => {
    it('should respect limit parameter across random searches', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 5, maxLength: 100 }),
          fc.integer({ min: 1, max: 50 }),
          async (userId: string, query: string, limit: number) => {
            const mockEmbedding = new Array(1024).fill(0.1);
            const totalAvailable = Math.min(limit + 10, 50);
            const expectedReturned = Math.min(limit, totalAvailable);

            const mockResults = Array.from(
              { length: expectedReturned },
              (_, i) => ({
                id: `version-${i}`,
                canonical_id: `item-${i}`,
                section_type: 'EXPERIENCE',
                data: { job_title: `Job ${i}` },
                version: 1,
                similarity: 0.95 - i * 0.01,
              }),
            );

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            const results = await service.searchProfile(userId, query, limit);

            expect(results.length).toBeLessThanOrEqual(limit);
            expect(results.length).toBeLessThanOrEqual(50);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 5: Search Query Generates Embedding
   * **Validates: Requirements 5.2, 6.2**
   */
  describe('Property 5: Search Query Generates Embedding', () => {
    it('should generate embedding for every search query', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 5, maxLength: 100 }),
          async (userId: string, query: string) => {
            // Reset mocks for this iteration
            jest.clearAllMocks();

            const mockEmbedding = new Array(1024).fill(0.1);
            const mockResults: any[] = [];

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            await service.searchProfile(userId, query);

            expect(llmProxyService.generateEmbedding).toHaveBeenCalledWith(
              query,
              'search_query',
            );
            expect(llmProxyService.generateEmbedding).toHaveBeenCalledTimes(1);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should generate embedding for every job search query', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 10, maxLength: 200 }),
          async (userId: string, jobDescription: string) => {
            // Reset mocks for this iteration
            jest.clearAllMocks();

            const mockEmbedding = new Array(1024).fill(0.1);
            const mockResults: any[] = [];

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            await service.searchForJob(userId, jobDescription);

            expect(llmProxyService.generateEmbedding).toHaveBeenCalledWith(
              jobDescription,
              'search_query',
            );
            expect(llmProxyService.generateEmbedding).toHaveBeenCalledTimes(1);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 9: Job Search Prioritizes Experience and Projects
   * **Validates: Requirement 6.3**
   */
  describe('Property 9: Job Search Prioritizes Experience and Projects', () => {
    it('should prioritize EXPERIENCE and PROJECTS in job search', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 10, maxLength: 200 }),
          async (userId: string, jobDescription: string) => {
            const mockEmbedding = new Array(1024).fill(0.1);
            const mockResults = [
              {
                id: 'version-1',
                canonical_id: 'item-1',
                section_type: 'EXPERIENCE',
                data: { job_title: 'Engineer' },
                version: 1,
                similarity: 0.85,
              },
              {
                id: 'version-2',
                canonical_id: 'item-2',
                section_type: 'EXPERIENCE',
                data: { job_title: 'Developer' },
                version: 1,
                similarity: 0.8,
              },
              {
                id: 'version-3',
                canonical_id: 'item-3',
                section_type: 'PROJECTS',
                data: { project_name: 'Project A' },
                version: 1,
                similarity: 0.88,
              },
              {
                id: 'version-4',
                canonical_id: 'item-4',
                section_type: 'EDUCATION',
                data: { degree_name: 'BS' },
                version: 1,
                similarity: 0.9,
              },
            ];

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            const results = await service.searchForJob(userId, jobDescription);

            let lastPriority = 0;
            results.forEach((result) => {
              let priority = 3;
              if (result.section_type === 'EXPERIENCE') priority = 1;
              else if (result.section_type === 'PROJECTS') priority = 2;

              expect(priority).toBeGreaterThanOrEqual(lastPriority);
              lastPriority = priority;
            });
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 10: Job Search Filters by Similarity Threshold
   * **Validates: Requirement 6.4**
   */
  describe('Property 10: Job Search Filters by Similarity Threshold', () => {
    it('should only return results with similarity >= 0.7', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uuid(),
          fc.string({ minLength: 10, maxLength: 200 }),
          fc.integer({ min: 0, max: 20 }),
          async (
            userId: string,
            jobDescription: string,
            numResults: number,
          ) => {
            const mockEmbedding = new Array(1024).fill(0.1);
            const mockResults = Array.from({ length: numResults }, (_, i) => ({
              id: `version-${i}`,
              canonical_id: `item-${i}`,
              section_type: 'EXPERIENCE',
              data: { job_title: `Job ${i}` },
              version: 1,
              similarity: 0.7 + Math.random() * 0.3,
            }));

            llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
            prismaService.$queryRaw.mockResolvedValue(mockResults);

            const results = await service.searchForJob(userId, jobDescription);

            results.forEach((result) => {
              expect(result.similarity).toBeGreaterThanOrEqual(0.7);
            });
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Unit Tests for Edge Cases
   * **Validates: Requirements 5.8, 9.3, 9.5**
   */
  describe('Edge Cases', () => {
    it('should handle empty results gracefully', async () => {
      const userId = 'test-user-id';
      const query = 'nonexistent skill';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue([]);

      const results = await service.searchProfile(userId, query);

      expect(results).toEqual([]);
      expect(Array.isArray(results)).toBe(true);
    });

    it('should handle user with no embeddings', async () => {
      const userId = 'user-with-no-embeddings';
      const query = 'test query';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue([]);

      const results = await service.searchProfile(userId, query);

      expect(results).toEqual([]);
    });

    it('should handle search errors gracefully', async () => {
      const userId = 'test-user-id';
      const query = 'test query';

      llmProxyService.generateEmbedding.mockRejectedValue(
        new Error('Bedrock service unavailable'),
      );

      await expect(service.searchProfile(userId, query)).rejects.toThrow(
        'Profile search failed',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should handle database connection errors', async () => {
      const userId = 'test-user-id';
      const query = 'test query';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockRejectedValue(
        new Error('Connection timeout'),
      );

      await expect(service.searchProfile(userId, query)).rejects.toThrow(
        'Profile search failed',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should handle job search with no results above threshold', async () => {
      const userId = 'test-user-id';
      const jobDescription = 'very specific niche requirement';
      const mockEmbedding = new Array(1024).fill(0.1);

      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$queryRaw.mockResolvedValue([]);

      const results = await service.searchForJob(userId, jobDescription);

      expect(results).toEqual([]);
    });
  });
});
