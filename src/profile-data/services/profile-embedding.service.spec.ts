import { Test, TestingModule } from '@nestjs/testing';
import { ChunkType, ProfileItemStatus, SectionType } from '@prisma/client';
import * as fc from 'fast-check';
import {
  PROFILE_CHUNKS_LOCK_NAMESPACE,
  ProfileEmbeddingService,
} from './profile-embedding.service';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { ProfileChunkGeneratorService } from './profile-chunk-generator.service';

describe('ProfileEmbeddingService', () => {
  let service: ProfileEmbeddingService;
  let prismaService: any;
  let llmProxyService: any;
  let loggerService: any;
  let chunkGeneratorService: any;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfileEmbeddingService,
        {
          provide: PrismaService,
          useValue: {
            profileItemVersion: {
              findUnique: jest.fn(),
            },
            $executeRaw: jest.fn(),
            $transaction: jest.fn(),
          },
        },
        {
          provide: LlmProxyService,
          useValue: {
            generateEmbedding: jest.fn(),
            generateEmbeddings: jest.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
          },
        },
        {
          provide: ProfileChunkGeneratorService,
          useValue: {
            generateChunks: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ProfileEmbeddingService>(ProfileEmbeddingService);
    prismaService = module.get(PrismaService);
    llmProxyService = module.get(LlmProxyService);
    loggerService = module.get(LoggerService);
    chunkGeneratorService = module.get(ProfileChunkGeneratorService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('generateEmbeddingAsync', () => {
    it('should successfully generate and store embedding for valid version', async () => {
      const versionId = 'test-version-id';
      const mockVersion = {
        id: versionId,
        section_type: SectionType.EXPERIENCE,
        data: {
          job_title: 'Software Engineer',
          company_name: 'Tech Corp',
          start_date: '2020-01',
          description: 'Built amazing software',
        },
      };
      const mockEmbedding = new Array(1024).fill(0.1);

      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        mockVersion as any,
      );
      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$executeRaw.mockResolvedValue(1 as any);

      await service.generateEmbeddingAsync(versionId);

      expect(prismaService.profileItemVersion.findUnique).toHaveBeenCalledWith({
        where: { id: versionId },
      });
      expect(llmProxyService.generateEmbedding).toHaveBeenCalled();
      expect(prismaService.$executeRaw).toHaveBeenCalled();
      expect(loggerService.debug).toHaveBeenCalledWith(
        `Successfully generated embedding for version ${versionId}`,
      );
    });

    it('should log warning and return early if version not found', async () => {
      const versionId = 'non-existent-id';
      prismaService.profileItemVersion.findUnique.mockResolvedValue(null);

      await service.generateEmbeddingAsync(versionId);

      expect(loggerService.warn).toHaveBeenCalledWith(
        `Version ${versionId} not found for embedding generation`,
      );
      expect(llmProxyService.generateEmbedding).not.toHaveBeenCalled();
    });

    it('should throw error if embedding has wrong dimensions', async () => {
      const versionId = 'test-version-id';
      const mockVersion = {
        id: versionId,
        section_type: SectionType.EXPERIENCE,
        data: { job_title: 'Engineer', company_name: 'Corp' },
      };
      const wrongDimensionEmbedding = new Array(512).fill(0.1); // Wrong size

      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        mockVersion as any,
      );
      llmProxyService.generateEmbedding.mockResolvedValue(
        wrongDimensionEmbedding,
      );

      await service.generateEmbeddingAsync(versionId);

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining(
          `Unexpected error generating embedding for version ${versionId}`,
        ),
        expect.any(String),
      );
    });

    it('should log error but not throw when LLM service fails', async () => {
      const versionId = 'test-version-id';
      const mockVersion = {
        id: versionId,
        section_type: SectionType.EXPERIENCE,
        data: { job_title: 'Engineer', company_name: 'Corp' },
      };

      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        mockVersion as any,
      );
      llmProxyService.generateEmbedding.mockRejectedValue(
        new Error('LLM service error'),
      );

      // Should not throw
      await expect(
        service.generateEmbeddingAsync(versionId),
      ).resolves.not.toThrow();

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining(
          `Unexpected error generating embedding for version ${versionId}`,
        ),
        expect.any(String),
      );
    });

    it('should log warning for throttling errors', async () => {
      const versionId = 'test-version-id';
      const mockVersion = {
        id: versionId,
        section_type: SectionType.EXPERIENCE,
        data: { job_title: 'Engineer', company_name: 'Corp' },
      };
      const throttlingError = new Error('Throttled');
      throttlingError.name = 'ThrottlingException';

      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        mockVersion as any,
      );
      llmProxyService.generateEmbedding.mockRejectedValue(throttlingError);

      await service.generateEmbeddingAsync(versionId);

      expect(loggerService.warn).toHaveBeenCalledWith(
        `Throttled embedding generation for version ${versionId}, will retry on next update`,
      );
    });

    it('should log error for service unavailable errors', async () => {
      const versionId = 'test-version-id';
      const mockVersion = {
        id: versionId,
        section_type: SectionType.EXPERIENCE,
        data: { job_title: 'Engineer', company_name: 'Corp' },
      };
      const unavailableError = new Error('Service unavailable');
      unavailableError.name = 'ServiceUnavailableException';

      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        mockVersion as any,
      );
      llmProxyService.generateEmbedding.mockRejectedValue(unavailableError);

      await service.generateEmbeddingAsync(versionId);

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining(`Bedrock unavailable for version ${versionId}`),
        expect.any(String),
      );
    });

    it('should log error but not throw when database update fails', async () => {
      const versionId = 'test-version-id';
      const mockVersion = {
        id: versionId,
        section_type: SectionType.EXPERIENCE,
        data: { job_title: 'Engineer', company_name: 'Corp' },
      };
      const mockEmbedding = new Array(1024).fill(0.1);

      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        mockVersion as any,
      );
      llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);
      prismaService.$executeRaw.mockRejectedValue(new Error('Database error'));

      // Should not throw
      await expect(
        service.generateEmbeddingAsync(versionId),
      ).resolves.not.toThrow();

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining(
          `Unexpected error generating embedding for version ${versionId}`,
        ),
        expect.any(String),
      );
    });
  });

  /**
   * Property 4: Profile Operations Succeed Despite Embedding Failures
   *
   * **Validates: Requirements 2.8, 9.2**
   *
   * For any profile item operation, the operation should complete successfully
   * even if embedding generation fails. This ensures that profile operations
   * never break due to embedding service issues.
   *
   * This property test generates random profile operations, mocks the embedding
   * service to fail in various ways, and verifies that:
   * 1. The generateEmbeddingAsync method does not throw errors
   * 2. Profile items would still be saved (database operations complete)
   * 3. Errors are logged appropriately
   */
  describe('Property 4: Profile Operations Succeed Despite Embedding Failures', () => {
    // Arbitrary for generating random version IDs
    const versionIdArb = fc.uuid();

    // Arbitrary for generating random profile item versions
    const profileItemVersionArb = fc.record({
      id: fc.uuid(),
      section_type: fc.constantFrom(
        SectionType.EXPERIENCE,
        SectionType.EDUCATION,
        SectionType.PROJECTS,
        SectionType.SKILLS,
        SectionType.CERTIFICATIONS,
        SectionType.AWARDS,
        SectionType.PUBLICATIONS,
        SectionType.VOLUNTEER_EXPERIENCE,
        SectionType.ABOUT_ME,
        SectionType.SKILLS_SUMMARY,
      ),
      data: fc.record({
        job_title: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
          nil: undefined,
        }),
        company_name: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
          nil: undefined,
        }),
        project_name: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
          nil: undefined,
        }),
        description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
          nil: undefined,
        }),
      }),
    });

    // Arbitrary for generating different error types
    const errorTypeArb = fc.constantFrom(
      'ThrottlingException',
      'ServiceUnavailableException',
      'ValidationException',
      'InternalServerError',
      'NetworkError',
      'TimeoutError',
    );

    /**
     * Test that generateEmbeddingAsync never throws errors
     * regardless of what failures occur in the embedding pipeline
     */
    it('should never throw errors when embedding generation fails', async () => {
      await fc.assert(
        fc.asyncProperty(
          profileItemVersionArb,
          errorTypeArb,
          async (mockVersion, errorType) => {
            // Setup: Mock database to return the version
            prismaService.profileItemVersion.findUnique.mockResolvedValue(
              mockVersion as any,
            );

            // Setup: Create error with specific type
            const error = new Error(`Simulated ${errorType}`);
            error.name = errorType;

            // Setup: Mock LLM service to throw the error
            llmProxyService.generateEmbedding.mockRejectedValue(error);

            // Execute: Call generateEmbeddingAsync
            // This should NOT throw despite the error
            await expect(
              service.generateEmbeddingAsync(mockVersion.id),
            ).resolves.not.toThrow();

            // Verify: Error was logged (not thrown)
            // Note: ThrottlingException logs as warn, others log as error
            if (errorType === 'ThrottlingException') {
              expect(loggerService.warn).toHaveBeenCalled();
            } else {
              expect(loggerService.error).toHaveBeenCalled();
            }
          },
        ),
        {
          numRuns: 100, // Minimum 100 iterations as per requirements
          verbose: false,
        },
      );
    });

    /**
     * Test that database errors during embedding storage don't throw
     */
    it('should not throw when database update fails', async () => {
      await fc.assert(
        fc.asyncProperty(profileItemVersionArb, async (mockVersion) => {
          // Setup: Mock database to return the version
          prismaService.profileItemVersion.findUnique.mockResolvedValue(
            mockVersion as any,
          );

          // Setup: Mock successful embedding generation
          const mockEmbedding = new Array(1024).fill(0.1);
          llmProxyService.generateEmbedding.mockResolvedValue(mockEmbedding);

          // Setup: Mock database update to fail
          const dbError = new Error('Database connection lost');
          prismaService.$executeRaw.mockRejectedValue(dbError);

          // Execute: Call generateEmbeddingAsync
          // This should NOT throw despite the database error
          await expect(
            service.generateEmbeddingAsync(mockVersion.id),
          ).resolves.not.toThrow();

          // Verify: Error was logged
          expect(loggerService.error).toHaveBeenCalled();
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test that throttling errors are logged as warnings (not errors)
     * and don't throw
     */
    it('should log throttling errors as warnings and not throw', async () => {
      await fc.assert(
        fc.asyncProperty(profileItemVersionArb, async (mockVersion) => {
          // Setup: Mock database to return the version
          prismaService.profileItemVersion.findUnique.mockResolvedValue(
            mockVersion as any,
          );

          // Setup: Create throttling error
          const throttlingError = new Error('Rate limit exceeded');
          throttlingError.name = 'ThrottlingException';

          // Setup: Mock LLM service to throw throttling error
          llmProxyService.generateEmbedding.mockRejectedValue(throttlingError);

          // Execute: Call generateEmbeddingAsync
          await expect(
            service.generateEmbeddingAsync(mockVersion.id),
          ).resolves.not.toThrow();

          // Verify: Throttling logged as warning (not error)
          expect(loggerService.warn).toHaveBeenCalledWith(
            expect.stringContaining('Throttled embedding generation'),
          );
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test that service unavailable errors are logged appropriately
     * and don't throw
     */
    it('should log service unavailable errors and not throw', async () => {
      await fc.assert(
        fc.asyncProperty(profileItemVersionArb, async (mockVersion) => {
          // Setup: Mock database to return the version
          prismaService.profileItemVersion.findUnique.mockResolvedValue(
            mockVersion as any,
          );

          // Setup: Create service unavailable error
          const unavailableError = new Error('Bedrock service unavailable');
          unavailableError.name = 'ServiceUnavailableException';

          // Setup: Mock LLM service to throw service unavailable error
          llmProxyService.generateEmbedding.mockRejectedValue(unavailableError);

          // Execute: Call generateEmbeddingAsync
          await expect(
            service.generateEmbeddingAsync(mockVersion.id),
          ).resolves.not.toThrow();

          // Verify: Service unavailable logged as error
          expect(loggerService.error).toHaveBeenCalledWith(
            expect.stringContaining('Bedrock unavailable'),
            expect.any(String),
          );
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test that invalid embedding dimensions don't throw
     * (validation error is caught and logged)
     */
    it('should not throw when embedding has invalid dimensions', async () => {
      await fc.assert(
        fc.asyncProperty(
          profileItemVersionArb,
          fc.integer({ min: 1, max: 2048 }).filter((n) => n !== 1024),
          async (mockVersion, wrongDimension) => {
            // Setup: Mock database to return the version
            prismaService.profileItemVersion.findUnique.mockResolvedValue(
              mockVersion as any,
            );

            // Setup: Mock LLM service to return wrong dimension embedding
            const wrongEmbedding = new Array(wrongDimension).fill(0.1);
            llmProxyService.generateEmbedding.mockResolvedValue(wrongEmbedding);

            // Execute: Call generateEmbeddingAsync
            await expect(
              service.generateEmbeddingAsync(mockVersion.id),
            ).resolves.not.toThrow();

            // Verify: Error was logged
            expect(loggerService.error).toHaveBeenCalled();

            // Verify: Database update was NOT called (invalid embedding not stored)
            expect(prismaService.$executeRaw).not.toHaveBeenCalled();
          },
        ),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test that missing version (not found in database) doesn't throw
     */
    it('should not throw when version is not found', async () => {
      await fc.assert(
        fc.asyncProperty(versionIdArb, async (versionId) => {
          // Setup: Mock database to return null (version not found)
          prismaService.profileItemVersion.findUnique.mockResolvedValue(null);

          // Execute: Call generateEmbeddingAsync
          await expect(
            service.generateEmbeddingAsync(versionId),
          ).resolves.not.toThrow();

          // Verify: Warning was logged
          expect(loggerService.warn).toHaveBeenCalledWith(
            expect.stringContaining('not found for embedding generation'),
          );

          // Verify: LLM service was NOT called
          expect(llmProxyService.generateEmbedding).not.toHaveBeenCalled();
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test that non-Error exceptions (e.g., strings, objects) don't throw
     */
    it('should not throw when non-Error exceptions occur', async () => {
      await fc.assert(
        fc.asyncProperty(
          profileItemVersionArb,
          fc.oneof(
            fc.string(),
            fc.record({ message: fc.string() }),
            fc.constant(null),
            fc.constant(undefined),
          ),
          async (mockVersion, nonErrorException) => {
            // Setup: Mock database to return the version
            prismaService.profileItemVersion.findUnique.mockResolvedValue(
              mockVersion as any,
            );

            // Setup: Mock LLM service to throw non-Error exception
            llmProxyService.generateEmbedding.mockRejectedValue(
              nonErrorException,
            );

            // Execute: Call generateEmbeddingAsync
            await expect(
              service.generateEmbeddingAsync(mockVersion.id),
            ).resolves.not.toThrow();

            // Verify: Error was logged (even for non-Error exceptions)
            expect(loggerService.error).toHaveBeenCalled();
          },
        ),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });
  });

  /**
   * Property 2: Embedding Text Contains Section Fields
   *
   * **Validates: Requirements 3.1-3.9**
   *
   * For any profile item, the constructed embedding text should contain
   * all relevant fields for that section type (title/name, description,
   * highlights, metadata).
   *
   * This property test generates random profile items of each section type,
   * constructs embedding text, and verifies all expected fields are present
   * in the output string.
   */
  describe('Property 2: Embedding Text Contains Section Fields', () => {
    // Arbitraries (generators) for each section type

    const experienceArb = fc.record({
      job_title: fc.string({ minLength: 1, maxLength: 100 }),
      company_name: fc.string({ minLength: 1, maxLength: 100 }),
      location: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      start_date: fc.string({ minLength: 1, maxLength: 20 }),
      end_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      employment_type: fc.option(
        fc.constantFrom('Full-time', 'Part-time', 'Contract', 'Freelance'),
        { nil: undefined },
      ),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
      highlights: fc.option(
        fc.array(fc.string({ minLength: 5, maxLength: 200 }), {
          minLength: 0,
          maxLength: 5,
        }),
        { nil: undefined },
      ),
      metadata: fc.option(
        fc.record({
          skills: fc.option(
            fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
              minLength: 0,
              maxLength: 10,
            }),
            { nil: undefined },
          ),
          technologies: fc.option(
            fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
              minLength: 0,
              maxLength: 10,
            }),
            { nil: undefined },
          ),
          tools: fc.option(
            fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
              minLength: 0,
              maxLength: 10,
            }),
            { nil: undefined },
          ),
        }),
        { nil: undefined },
      ),
    });

    const educationArb = fc.record({
      degree_name: fc.string({ minLength: 1, maxLength: 100 }),
      institution_name: fc.string({ minLength: 1, maxLength: 100 }),
      field_of_study: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      location: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      start_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      end_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      grade: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
      highlights: fc.option(
        fc.array(fc.string({ minLength: 5, maxLength: 200 }), {
          minLength: 0,
          maxLength: 5,
        }),
        { nil: undefined },
      ),
      activities: fc.option(fc.string({ minLength: 10, maxLength: 200 }), {
        nil: undefined,
      }),
    });

    const projectArb = fc.record({
      project_name: fc.string({ minLength: 1, maxLength: 100 }),
      role: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      organization: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      start_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      end_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
      metadata: fc.option(
        fc.record({
          technologies: fc.option(
            fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
              minLength: 0,
              maxLength: 10,
            }),
            { nil: undefined },
          ),
          skills: fc.option(
            fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
              minLength: 0,
              maxLength: 10,
            }),
            { nil: undefined },
          ),
          tools: fc.option(
            fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
              minLength: 0,
              maxLength: 10,
            }),
            { nil: undefined },
          ),
        }),
        { nil: undefined },
      ),
      highlights: fc.option(
        fc.array(fc.string({ minLength: 5, maxLength: 200 }), {
          minLength: 0,
          maxLength: 5,
        }),
        { nil: undefined },
      ),
      project_url: fc.option(fc.webUrl(), { nil: undefined }),
    });

    const skillArb = fc.record({
      skill_name: fc.string({ minLength: 1, maxLength: 100 }),
      category: fc.option(
        fc.constantFrom(
          'Programming Languages',
          'Frameworks',
          'Tools',
          'Soft Skills',
        ),
        { nil: undefined },
      ),
      proficiency: fc.option(
        fc.constantFrom('Beginner', 'Intermediate', 'Advanced', 'Expert'),
        { nil: undefined },
      ),
      years_of_experience: fc.option(fc.integer({ min: 0, max: 30 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 200 }), {
        nil: undefined,
      }),
    });

    const certificationArb = fc.record({
      name: fc.string({ minLength: 1, maxLength: 100 }),
      issuing_organization: fc.option(
        fc.string({ minLength: 1, maxLength: 100 }),
        {
          nil: undefined,
        },
      ),
      issue_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      expiration_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      credential_id: fc.option(fc.string({ minLength: 1, maxLength: 50 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
      credential_url: fc.option(fc.webUrl(), { nil: undefined }),
    });

    const awardArb = fc.record({
      title: fc.string({ minLength: 1, maxLength: 100 }),
      awarder: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
    });

    const publicationArb = fc.record({
      title: fc.string({ minLength: 1, maxLength: 200 }),
      publisher: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      authors: fc.option(
        fc.array(fc.string({ minLength: 1, maxLength: 100 }), {
          minLength: 0,
          maxLength: 10,
        }),
        { nil: undefined },
      ),
      publication_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
      publication_url: fc.option(fc.webUrl(), { nil: undefined }),
    });

    const volunteerArb = fc.record({
      organization: fc.string({ minLength: 1, maxLength: 100 }),
      role: fc.option(fc.string({ minLength: 1, maxLength: 100 }), {
        nil: undefined,
      }),
      start_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      end_date: fc.option(fc.string({ minLength: 1, maxLength: 20 }), {
        nil: undefined,
      }),
      description: fc.option(fc.string({ minLength: 10, maxLength: 500 }), {
        nil: undefined,
      }),
      highlights: fc.option(
        fc.array(fc.string({ minLength: 5, maxLength: 200 }), {
          minLength: 0,
          maxLength: 5,
        }),
        { nil: undefined },
      ),
    });

    const singleItemArb = fc.record({
      text: fc.string({ minLength: 10, maxLength: 1000 }),
    });

    /**
     * Test EXPERIENCE section
     * **Validates: Requirement 3.1**
     */
    it('should include all relevant fields for EXPERIENCE items', () => {
      fc.assert(
        fc.property(experienceArb, (data) => {
          // Call the private method via type assertion
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.EXPERIENCE,
          );

          // Verify required fields are present
          expect(embeddingText).toContain(data.job_title);
          expect(embeddingText).toContain(data.company_name);
          expect(embeddingText).toContain(data.start_date);

          // Verify optional fields are present when provided
          if (data.location) {
            expect(embeddingText).toContain(data.location);
          }
          if (data.end_date) {
            expect(embeddingText).toContain(data.end_date);
          }
          if (data.employment_type) {
            expect(embeddingText).toContain(data.employment_type);
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
          if (data.highlights && data.highlights.length > 0) {
            data.highlights.forEach((highlight) => {
              expect(embeddingText).toContain(highlight);
            });
          }
          if (data.metadata?.skills && data.metadata.skills.length > 0) {
            data.metadata.skills.forEach((skill) => {
              expect(embeddingText).toContain(skill);
            });
          }
          if (
            data.metadata?.technologies &&
            data.metadata.technologies.length > 0
          ) {
            data.metadata.technologies.forEach((tech) => {
              expect(embeddingText).toContain(tech);
            });
          }
          if (data.metadata?.tools && data.metadata.tools.length > 0) {
            data.metadata.tools.forEach((tool) => {
              expect(embeddingText).toContain(tool);
            });
          }
        }),
        {
          numRuns: 100, // Minimum 100 iterations as per requirements
          verbose: false,
        },
      );
    });

    /**
     * Test EDUCATION section
     * **Validates: Requirement 3.2**
     */
    it('should include all relevant fields for EDUCATION items', () => {
      fc.assert(
        fc.property(educationArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.EDUCATION,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.degree_name);
          expect(embeddingText).toContain(data.institution_name);

          // Verify optional fields when provided
          if (data.field_of_study) {
            expect(embeddingText).toContain(data.field_of_study);
          }
          if (data.location) {
            expect(embeddingText).toContain(data.location);
          }
          if (data.start_date) {
            expect(embeddingText).toContain(data.start_date);
            // end_date only included when start_date is present
            if (data.end_date) {
              expect(embeddingText).toContain(data.end_date);
            }
          }
          if (data.grade) {
            expect(embeddingText).toContain(data.grade);
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
          if (data.highlights && data.highlights.length > 0) {
            data.highlights.forEach((highlight) => {
              expect(embeddingText).toContain(highlight);
            });
          }
          if (data.activities) {
            expect(embeddingText).toContain(data.activities);
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test PROJECTS section
     * **Validates: Requirement 3.3**
     */
    it('should include all relevant fields for PROJECTS items', () => {
      fc.assert(
        fc.property(projectArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.PROJECTS,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.project_name);

          // Verify optional fields when provided
          if (data.role) {
            expect(embeddingText).toContain(data.role);
          }
          if (data.organization) {
            expect(embeddingText).toContain(data.organization);
          }
          if (data.start_date) {
            expect(embeddingText).toContain(data.start_date);
            // end_date only included when start_date is present
            if (data.end_date) {
              expect(embeddingText).toContain(data.end_date);
            }
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
          if (
            data.metadata?.technologies &&
            data.metadata.technologies.length > 0
          ) {
            data.metadata.technologies.forEach((tech) => {
              expect(embeddingText).toContain(tech);
            });
          }
          if (data.metadata?.skills && data.metadata.skills.length > 0) {
            data.metadata.skills.forEach((skill) => {
              expect(embeddingText).toContain(skill);
            });
          }
          if (data.metadata?.tools && data.metadata.tools.length > 0) {
            data.metadata.tools.forEach((tool) => {
              expect(embeddingText).toContain(tool);
            });
          }
          if (data.highlights && data.highlights.length > 0) {
            data.highlights.forEach((highlight) => {
              expect(embeddingText).toContain(highlight);
            });
          }
          if (data.project_url) {
            expect(embeddingText).toContain(data.project_url);
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test SKILLS section
     * **Validates: Requirement 3.4**
     */
    it('should include all relevant fields for SKILLS items', () => {
      fc.assert(
        fc.property(skillArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.SKILLS,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.skill_name);

          // Verify optional fields when provided
          if (data.category) {
            expect(embeddingText).toContain(data.category);
          }
          if (data.proficiency) {
            expect(embeddingText).toContain(data.proficiency);
          }
          // years_of_experience is only included if truthy (not 0, null, undefined)
          // This matches the implementation: if (skill.years_of_experience)
          if (data.years_of_experience) {
            expect(embeddingText).toContain(String(data.years_of_experience));
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test CERTIFICATIONS section
     * **Validates: Requirement 3.5**
     */
    it('should include all relevant fields for CERTIFICATIONS items', () => {
      fc.assert(
        fc.property(certificationArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.CERTIFICATIONS,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.name);

          // Verify optional fields when provided
          if (data.issuing_organization) {
            expect(embeddingText).toContain(data.issuing_organization);
          }
          if (data.issue_date) {
            expect(embeddingText).toContain(data.issue_date);
          }
          if (data.expiration_date) {
            expect(embeddingText).toContain(data.expiration_date);
          }
          if (data.credential_id) {
            expect(embeddingText).toContain(data.credential_id);
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
          if (data.credential_url) {
            expect(embeddingText).toContain(data.credential_url);
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test AWARDS section
     * **Validates: Requirement 3.6**
     */
    it('should include all relevant fields for AWARDS items', () => {
      fc.assert(
        fc.property(awardArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.AWARDS,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.title);

          // Verify optional fields when provided
          if (data.awarder) {
            expect(embeddingText).toContain(data.awarder);
          }
          if (data.date) {
            expect(embeddingText).toContain(data.date);
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test PUBLICATIONS section
     * **Validates: Requirement 3.7**
     */
    it('should include all relevant fields for PUBLICATIONS items', () => {
      fc.assert(
        fc.property(publicationArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.PUBLICATIONS,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.title);

          // Verify optional fields when provided
          if (data.publisher) {
            expect(embeddingText).toContain(data.publisher);
          }
          if (data.authors && data.authors.length > 0) {
            data.authors.forEach((author) => {
              expect(embeddingText).toContain(author);
            });
          }
          if (data.publication_date) {
            expect(embeddingText).toContain(data.publication_date);
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
          if (data.publication_url) {
            expect(embeddingText).toContain(data.publication_url);
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test VOLUNTEER_EXPERIENCE section
     * **Validates: Requirement 3.8**
     */
    it('should include all relevant fields for VOLUNTEER_EXPERIENCE items', () => {
      fc.assert(
        fc.property(volunteerArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.VOLUNTEER_EXPERIENCE,
          );

          // Verify required fields
          expect(embeddingText).toContain(data.organization);

          // Verify optional fields when provided
          if (data.role) {
            expect(embeddingText).toContain(data.role);
          }
          if (data.start_date) {
            expect(embeddingText).toContain(data.start_date);
            // end_date only included when start_date is present
            if (data.end_date) {
              expect(embeddingText).toContain(data.end_date);
            }
          }
          if (data.description) {
            expect(embeddingText).toContain(data.description);
          }
          if (data.highlights && data.highlights.length > 0) {
            data.highlights.forEach((highlight) => {
              expect(embeddingText).toContain(highlight);
            });
          }
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test ABOUT_ME section
     * **Validates: Requirement 3.9**
     */
    it('should include full text content for ABOUT_ME items', () => {
      fc.assert(
        fc.property(singleItemArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.ABOUT_ME,
          );

          // Verify the text content is present
          expect(embeddingText).toContain(data.text);
          expect(embeddingText).toContain('About Me');
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });

    /**
     * Test SKILLS_SUMMARY section
     * **Validates: Requirement 3.9**
     */
    it('should include full text content for SKILLS_SUMMARY items', () => {
      fc.assert(
        fc.property(singleItemArb, (data) => {
          const embeddingText = (service as any).constructEmbeddingText(
            data,
            SectionType.SKILLS_SUMMARY,
          );

          // Verify the text content is present
          expect(embeddingText).toContain(data.text);
          expect(embeddingText).toContain('Skills Summary');
        }),
        {
          numRuns: 100,
          verbose: false,
        },
      );
    });
  });

  /**
   * Unit tests for embedding text construction
   * Tests specific examples, edge cases, and structured format
   * **Validates: Requirements 3.1-3.9**
   */
  describe('constructEmbeddingText - Unit Tests', () => {
    describe('EXPERIENCE section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          job_title: 'Senior Software Engineer',
          company_name: 'Tech Corp',
          location: 'San Francisco, CA',
          start_date: '2020-01',
          end_date: '2023-06',
          employment_type: 'Full-time',
          description: 'Led development of cloud infrastructure',
          highlights: ['Reduced latency by 40%', 'Mentored 5 junior engineers'],
          metadata: {
            skills: ['Python', 'JavaScript'],
            technologies: ['Docker', 'Kubernetes'],
            tools: ['Jenkins', 'Grafana'],
          },
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain(
          'Experience: Senior Software Engineer at Tech Corp',
        );
        expect(result).toContain('Company: Tech Corp');
        expect(result).toContain('Location: San Francisco, CA');
        expect(result).toContain('Duration: 2020-01 - 2023-06');
        expect(result).toContain('Type: Full-time');
        expect(result).toContain(
          'Description: Led development of cloud infrastructure',
        );
        expect(result).toContain('Highlights:');
        expect(result).toContain('- Reduced latency by 40%');
        expect(result).toContain('- Mentored 5 junior engineers');
        expect(result).toContain('Skills: Python, JavaScript');
        expect(result).toContain('Technologies: Docker, Kubernetes');
        expect(result).toContain('Tools: Jenkins, Grafana');
      });

      it('should handle missing optional fields gracefully', () => {
        const data = {
          job_title: 'Engineer',
          company_name: 'Company',
          start_date: '2020-01',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Experience: Engineer at Company');
        expect(result).toContain('Duration: 2020-01 - Present');
        expect(result).not.toContain('Location:');
        expect(result).not.toContain('Description:');
        expect(result).not.toContain('Highlights:');
      });

      it('should handle current position (no end_date)', () => {
        const data = {
          job_title: 'Software Engineer',
          company_name: 'Current Corp',
          start_date: '2023-01',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Duration: 2023-01 - Present');
      });

      it('should handle empty metadata arrays', () => {
        const data = {
          job_title: 'Engineer',
          company_name: 'Company',
          start_date: '2020-01',
          metadata: {
            skills: [],
            technologies: [],
            tools: [],
          },
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).not.toContain('Skills:');
        expect(result).not.toContain('Technologies:');
        expect(result).not.toContain('Tools:');
      });

      it('should filter out non-string values in metadata arrays', () => {
        const data = {
          job_title: 'Engineer',
          company_name: 'Company',
          start_date: '2020-01',
          metadata: {
            skills: ['Python', null, 'JavaScript', undefined, 123],
            technologies: ['Docker', '', 'Kubernetes'],
          },
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Skills: Python, JavaScript');
        expect(result).toContain('Technologies: Docker, , Kubernetes');
      });
    });

    describe('EDUCATION section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          degree_name: 'Master of Science',
          institution_name: 'Stanford University',
          field_of_study: 'Computer Science',
          location: 'Stanford, CA',
          start_date: '2018-09',
          end_date: '2020-06',
          grade: '3.9/4.0',
          description: 'Focus on distributed systems',
          highlights: ["Dean's List", 'Research Assistant'],
          activities: 'Computer Science Club, Hackathons',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EDUCATION,
        );

        expect(result).toContain(
          'Education: Master of Science in Computer Science',
        );
        expect(result).toContain('Institution: Stanford University');
        expect(result).toContain('Location: Stanford, CA');
        expect(result).toContain('Duration: 2018-09 - 2020-06');
        expect(result).toContain('Grade: 3.9/4.0');
        expect(result).toContain('Description: Focus on distributed systems');
        expect(result).toContain('Highlights:');
        expect(result).toContain("- Dean's List");
        expect(result).toContain(
          'Activities: Computer Science Club, Hackathons',
        );
      });

      it('should handle missing optional fields', () => {
        const data = {
          degree_name: 'Bachelor of Science',
          institution_name: 'University',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EDUCATION,
        );

        expect(result).toContain('Education: Bachelor of Science');
        expect(result).toContain('Institution: University');
        expect(result).not.toContain('Field:');
        expect(result).not.toContain('Duration:');
      });

      it('should avoid duplicate field_of_study in title line', () => {
        const data = {
          degree_name: 'Bachelor',
          field_of_study: 'Engineering',
          institution_name: 'University',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EDUCATION,
        );

        expect(result).toContain('Education: Bachelor in Engineering');
        // Should not have "Field: Engineering" since it's in the title
        const fieldCount = (result.match(/Engineering/g) || []).length;
        expect(fieldCount).toBe(1);
      });
    });

    describe('PROJECTS section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          project_name: 'E-commerce Platform',
          role: 'Lead Developer',
          organization: 'Startup Inc',
          start_date: '2021-01',
          end_date: '2022-12',
          description: 'Built scalable e-commerce platform',
          metadata: {
            technologies: ['React', 'Node.js', 'PostgreSQL'],
          },
          highlights: ['10k concurrent users', '99.9% uptime'],
          project_url: 'https://example.com',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.PROJECTS,
        );

        expect(result).toContain(
          'Project: E-commerce Platform - Lead Developer',
        );
        expect(result).toContain('Organization: Startup Inc');
        expect(result).toContain('Duration: 2021-01 - 2022-12');
        expect(result).toContain(
          'Description: Built scalable e-commerce platform',
        );
        expect(result).toContain('Technologies: React, Node.js, PostgreSQL');
        expect(result).toContain('Highlights:');
        expect(result).toContain('- 10k concurrent users');
        expect(result).toContain('URL: https://example.com');
      });

      it('should handle missing optional fields', () => {
        const data = {
          project_name: 'Simple Project',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.PROJECTS,
        );

        expect(result).toContain('Project: Simple Project');
        expect(result).not.toContain('Role:');
        expect(result).not.toContain('Organization:');
      });

      it('should handle ongoing projects', () => {
        const data = {
          project_name: 'Current Project',
          start_date: '2023-01',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.PROJECTS,
        );

        expect(result).toContain('Duration: 2023-01 - Present');
      });
    });

    describe('SKILLS section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          skill_name: 'Python',
          category: 'Programming Languages',
          proficiency: 'Expert',
          years_of_experience: 5,
          description: 'Backend development and data science',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.SKILLS,
        );

        expect(result).toContain('Skill: Python');
        expect(result).toContain('Category: Programming Languages');
        expect(result).toContain('Proficiency: Expert');
        expect(result).toContain('Experience: 5 years');
        expect(result).toContain(
          'Description: Backend development and data science',
        );
      });

      it('should handle missing optional fields', () => {
        const data = {
          skill_name: 'JavaScript',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.SKILLS,
        );

        expect(result).toContain('Skill: JavaScript');
        expect(result).not.toContain('Category:');
        expect(result).not.toContain('Proficiency:');
      });

      it('should handle zero years of experience', () => {
        const data = {
          skill_name: 'New Skill',
          years_of_experience: 0,
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.SKILLS,
        );

        // years_of_experience: 0 is falsy, so it should not be included
        expect(result).not.toContain('Experience:');
      });
    });

    describe('CERTIFICATIONS section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          name: 'AWS Solutions Architect',
          issuing_organization: 'Amazon Web Services',
          issue_date: '2021-06',
          expiration_date: '2024-06',
          credential_id: 'ABC123',
          description: 'Professional-level cloud architecture',
          credential_url: 'https://aws.amazon.com/certification',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.CERTIFICATIONS,
        );

        expect(result).toContain(
          'Certification: AWS Solutions Architect from Amazon Web Services',
        );
        expect(result).toContain('Date Issued: 2021-06');
        expect(result).toContain('Expires: 2024-06');
        expect(result).toContain('Credential ID: ABC123');
        expect(result).toContain(
          'Description: Professional-level cloud architecture',
        );
        expect(result).toContain('URL: https://aws.amazon.com/certification');
      });

      it('should handle missing optional fields', () => {
        const data = {
          name: 'Basic Certification',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.CERTIFICATIONS,
        );

        expect(result).toContain('Certification: Basic Certification');
        expect(result).not.toContain('Issuer:');
        expect(result).not.toContain('Date Issued:');
      });
    });

    describe('AWARDS section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          title: 'Employee of the Year',
          awarder: 'Tech Corp',
          date: '2022-12',
          description: 'Outstanding performance and leadership',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.AWARDS,
        );

        expect(result).toContain('Award: Employee of the Year from Tech Corp');
        expect(result).toContain('Date: 2022-12');
        expect(result).toContain(
          'Description: Outstanding performance and leadership',
        );
      });

      it('should handle missing optional fields', () => {
        const data = {
          name: 'Achievement Award',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.AWARDS,
        );

        expect(result).toContain('Award: Achievement Award');
        expect(result).not.toContain('Issuer:');
        expect(result).not.toContain('Date:');
      });
    });

    describe('PUBLICATIONS section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          title: 'Distributed Systems at Scale',
          publisher: 'ACM',
          authors: ['John Doe', 'Jane Smith'],
          date: '2022-03',
          description: 'Research on distributed consensus algorithms',
          url: 'https://dl.acm.org/example',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.PUBLICATIONS,
        );

        expect(result).toContain(
          'Publication: Distributed Systems at Scale - ACM',
        );
        expect(result).toContain('Authors: John Doe, Jane Smith');
        expect(result).toContain('Date: 2022-03');
        expect(result).toContain(
          'Description: Research on distributed consensus algorithms',
        );
        expect(result).toContain('URL: https://dl.acm.org/example');
      });

      it('should handle missing optional fields', () => {
        const data = {
          title: 'Research Paper',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.PUBLICATIONS,
        );

        expect(result).toContain('Publication: Research Paper');
        expect(result).not.toContain('Publisher:');
        expect(result).not.toContain('Authors:');
      });

      it('should handle empty authors array', () => {
        const data = {
          title: 'Paper',
          authors: [],
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.PUBLICATIONS,
        );

        expect(result).not.toContain('Authors:');
      });
    });

    describe('VOLUNTEER_EXPERIENCE section', () => {
      it('should construct complete text with all fields', () => {
        const data = {
          organization: 'Red Cross',
          role: 'Volunteer Coordinator',
          startDate: '2020-01',
          endDate: '2021-12',
          description: 'Organized community outreach programs',
          highlights: ['Coordinated 50+ volunteers', 'Raised $10k'],
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.VOLUNTEER_EXPERIENCE,
        );

        expect(result).toContain(
          'Volunteer: Volunteer Coordinator at Red Cross',
        );
        expect(result).toContain('Duration: 2020-01 - 2021-12');
        expect(result).toContain(
          'Description: Organized community outreach programs',
        );
        expect(result).toContain('Highlights:');
        expect(result).toContain('- Coordinated 50+ volunteers');
      });

      it('should handle missing optional fields', () => {
        const data = {
          organization: 'Local Charity',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.VOLUNTEER_EXPERIENCE,
        );

        expect(result).toContain('Volunteer at Local Charity');
        expect(result).not.toContain('Role:');
        expect(result).not.toContain('Duration:');
      });

      it('should handle ongoing volunteer work', () => {
        const data = {
          organization: 'Community Center',
          role: 'Tutor',
          start_date: '2023-01',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.VOLUNTEER_EXPERIENCE,
        );

        expect(result).toContain('Duration: 2023-01 - Present');
      });
    });

    describe('ABOUT_ME section', () => {
      it('should construct text with section header and content', () => {
        const data = {
          text: 'Passionate software engineer with 10 years of experience building scalable systems.',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.ABOUT_ME,
        );

        expect(result).toContain('About Me:');
        expect(result).toContain(
          'Passionate software engineer with 10 years of experience building scalable systems.',
        );
      });

      it('should handle alternative field names', () => {
        const data = {
          content: 'This is my about me content',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.ABOUT_ME,
        );

        expect(result).toContain('About Me:');
        expect(result).toContain('This is my about me content');
      });

      it('should fallback to JSON stringify if no text field found', () => {
        const data = {
          unknownField: 'Some value',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.ABOUT_ME,
        );

        expect(result).toContain('About Me:');
        expect(result).toContain('unknownField');
      });
    });

    describe('SKILLS_SUMMARY section', () => {
      it('should construct text with section header and content', () => {
        const data = {
          text: 'Expert in Python, JavaScript, and cloud technologies. Strong background in distributed systems.',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.SKILLS_SUMMARY,
        );

        expect(result).toContain('Skills Summary:');
        expect(result).toContain(
          'Expert in Python, JavaScript, and cloud technologies.',
        );
      });

      it('should handle alternative field names', () => {
        const data = {
          summary: 'My skills summary',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.SKILLS_SUMMARY,
        );

        expect(result).toContain('Skills Summary:');
        expect(result).toContain('My skills summary');
      });
    });

    describe('Edge cases and error handling', () => {
      it('should handle null data', () => {
        const result = (service as any).constructEmbeddingText(
          null,
          SectionType.EXPERIENCE,
        );

        expect(result).toBe('null');
      });

      it('should handle undefined data', () => {
        const result = (service as any).constructEmbeddingText(
          undefined,
          SectionType.EXPERIENCE,
        );

        // undefined is not an object, so it returns undefined (not the string "undefined")
        expect(result).toBeUndefined();
      });

      it('should handle non-object data', () => {
        const result = (service as any).constructEmbeddingText(
          'string data',
          SectionType.EXPERIENCE,
        );

        expect(result).toBe('"string data"');
      });

      it('should handle empty object', () => {
        const result = (service as any).constructEmbeddingText(
          {},
          SectionType.EXPERIENCE,
        );

        expect(result).toBe('');
      });

      it('should handle unknown section type', () => {
        const data = { field: 'value' };
        const result = (service as any).constructEmbeddingText(
          data,
          'UNKNOWN_TYPE' as SectionType,
        );

        expect(result).toContain('field');
        expect(result).toContain('value');
      });

      it('should produce structured, newline-separated output', () => {
        const data = {
          jobTitle: 'Engineer',
          company: 'Company',
          startDate: '2020-01',
          description: 'Description text',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        // Should have multiple lines
        const lines = result.split('\n');
        expect(lines.length).toBeGreaterThan(1);

        // Each line should have meaningful content
        lines.forEach((line: string) => {
          if (line.trim()) {
            expect(line.length).toBeGreaterThan(0);
          }
        });
      });

      it('should handle special characters in text fields', () => {
        const data = {
          job_title: 'Engineer & Developer',
          company_name: 'Company "Best" Inc.',
          description: 'Work with <HTML> & {JSON}',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Engineer & Developer');
        expect(result).toContain('Company "Best" Inc.');
        expect(result).toContain('Work with <HTML> & {JSON}');
      });

      it('should handle very long text fields', () => {
        const longDescription = 'A'.repeat(5000);
        const data = {
          jobTitle: 'Engineer',
          company: 'Company',
          startDate: '2020-01',
          description: longDescription,
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain(longDescription);
        expect(result.length).toBeGreaterThan(5000);
      });

      it('should handle unicode characters', () => {
        const data = {
          jobTitle: 'Software Engineer 软件工程师',
          company: 'Tech Corp 科技公司',
          description: 'Building systems with émojis 🚀',
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('软件工程师');
        expect(result).toContain('科技公司');
        expect(result).toContain('🚀');
      });
    });

    describe('Metadata inclusion', () => {
      it('should include all metadata fields when present', () => {
        const data = {
          jobTitle: 'Engineer',
          company: 'Company',
          startDate: '2020-01',
          metadata: {
            skills: ['Python', 'Java'],
            technologies: ['Docker', 'Kubernetes'],
            tools: ['Git', 'Jenkins'],
          },
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Skills: Python, Java');
        expect(result).toContain('Technologies: Docker, Kubernetes');
        expect(result).toContain('Tools: Git, Jenkins');
      });

      it('should handle partial metadata', () => {
        const data = {
          jobTitle: 'Engineer',
          company: 'Company',
          startDate: '2020-01',
          metadata: {
            skills: ['Python'],
          },
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Skills: Python');
        expect(result).not.toContain('Technologies:');
        expect(result).not.toContain('Tools:');
      });

      it('should handle metadata with undefined values', () => {
        const data = {
          jobTitle: 'Engineer',
          company: 'Company',
          startDate: '2020-01',
          metadata: {
            skills: undefined,
            technologies: null,
            tools: ['Git'],
          },
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).not.toContain('Skills:');
        expect(result).not.toContain('Technologies:');
        expect(result).toContain('Tools: Git');
      });
    });

    describe('Highlights formatting', () => {
      it('should format highlights as bullet points', () => {
        const data = {
          job_title: 'Engineer',
          company_name: 'Company',
          start_date: '2020-01',
          highlights: [
            'First achievement',
            'Second achievement',
            'Third achievement',
          ],
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Highlights:');
        expect(result).toContain('- First achievement');
        expect(result).toContain('- Second achievement');
        expect(result).toContain('- Third achievement');
      });

      it('should handle single highlight', () => {
        const data = {
          job_title: 'Engineer',
          company_name: 'Company',
          start_date: '2020-01',
          highlights: ['Only one achievement'],
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('Highlights:');
        expect(result).toContain('- Only one achievement');
      });

      it('should skip highlights section if array is empty', () => {
        const data = {
          job_title: 'Engineer',
          company_name: 'Company',
          start_date: '2020-01',
          highlights: [],
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).not.toContain('Highlights:');
      });

      it('should filter out non-string highlights', () => {
        const data = {
          jobTitle: 'Engineer',
          company: 'Company',
          startDate: '2020-01',
          highlights: [
            'Valid highlight',
            null,
            undefined,
            123,
            { obj: 'value' },
          ],
        };

        const result = (service as any).constructEmbeddingText(
          data,
          SectionType.EXPERIENCE,
        );

        expect(result).toContain('- Valid highlight');
        expect(result).not.toContain('null');
        expect(result).not.toContain('undefined');
        expect(result).not.toContain('123');
      });
    });
  });

  describe('generateChunkedEmbeddingsAsync', () => {
    const versionId = 'version-1';
    const activeVersion = {
      id: versionId,
      canonical_id: 'experience-1',
      auth0_user_id: 'user-1',
      section_type: SectionType.EXPERIENCE,
      status: ProfileItemStatus.ACTIVE,
      data: { job_title: 'Developer', company_name: 'Acme' },
    };
    const vector = (n: number): number[] => new Array(1024).fill(n);
    let txExecuteRaw: jest.Mock;

    beforeEach(() => {
      txExecuteRaw = jest.fn().mockResolvedValue(0);
      prismaService.$transaction.mockImplementation(
        (callback: (tx: unknown) => Promise<unknown>) =>
          callback({ $executeRaw: txExecuteRaw }),
      );
    });

    /** The SQL text and bound values of one `$executeRaw` call. */
    const sqlOf = (call: unknown[]): { text: string; values: unknown[] } => ({
      text: (call[0] as TemplateStringsArray).join('?'),
      values: call.slice(1),
    });

    it('embeds every chunk of the item in one batched call and writes them in one transaction', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
        { type: ChunkType.DESCRIPTION, text: 'Built the billing service' },
        { type: ChunkType.HIGHLIGHT, text: 'Cut costs by 30%' },
      ]);
      llmProxyService.generateEmbeddings.mockResolvedValue([
        vector(1),
        vector(2),
        vector(3),
      ]);

      await expect(
        service.generateChunkedEmbeddingsAsync(versionId),
      ).resolves.toBeUndefined();

      expect(llmProxyService.generateEmbeddings).toHaveBeenCalledTimes(1);
      expect(llmProxyService.generateEmbeddings).toHaveBeenCalledWith(
        ['Developer at Acme', 'Built the billing service', 'Cut costs by 30%'],
        'search_document',
      );
      expect(llmProxyService.generateEmbedding).not.toHaveBeenCalled();
      expect(prismaService.$transaction).toHaveBeenCalledTimes(1);
      expect(prismaService.$executeRaw).not.toHaveBeenCalled();

      expect(txExecuteRaw).toHaveBeenCalledTimes(3);
      const [lock, remove, insert] = txExecuteRaw.mock.calls.map(sqlOf);
      expect(lock.text).toContain('pg_advisory_xact_lock');
      expect(lock.values).toEqual([PROFILE_CHUNKS_LOCK_NAMESPACE, versionId]);
      expect(remove.text).toContain(
        'DELETE FROM user_content.profile_item_chunks',
      );
      expect(remove.values).toEqual([versionId]);
      expect(insert.text).toContain(
        'INSERT INTO user_content.profile_item_chunks',
      );
      expect(insert.values).toEqual([
        versionId,
        'experience-1',
        'user-1',
        SectionType.EXPERIENCE,
        [ChunkType.TITLE_ROLE, ChunkType.DESCRIPTION, ChunkType.HIGHLIGHT],
        [0, 1, 2],
        ['Developer at Acme', 'Built the billing service', 'Cut costs by 30%'],
        [1, 2, 3].map((n) => `[${vector(n).join(',')}]`),
      ]);
    });

    it('drops empty and whitespace-only chunk texts before embedding', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
        { type: ChunkType.DESCRIPTION, text: '   ' },
        { type: ChunkType.METADATA, text: '' },
        { type: ChunkType.HIGHLIGHT, text: 'Cut costs by 30%' },
      ]);
      llmProxyService.generateEmbeddings.mockResolvedValue([
        vector(1),
        vector(2),
      ]);

      await expect(service.writeChunks(versionId)).resolves.toBe(2);

      expect(llmProxyService.generateEmbeddings).toHaveBeenCalledWith(
        ['Developer at Acme', 'Cut costs by 30%'],
        'search_document',
      );
      const insert = sqlOf(txExecuteRaw.mock.calls[2]);
      expect(insert.values.slice(4, 7)).toEqual([
        [ChunkType.TITLE_ROLE, ChunkType.HIGHLIGHT],
        [0, 1],
        ['Developer at Acme', 'Cut costs by 30%'],
      ]);
    });

    it.each([ProfileItemStatus.DRAFT, ProfileItemStatus.SUPERSEDED])(
      'skips a %s version without calling the model',
      async (status) => {
        prismaService.profileItemVersion.findUnique.mockResolvedValue({
          ...activeVersion,
          status,
        });

        await expect(service.writeChunks(versionId)).resolves.toBe(0);

        expect(chunkGeneratorService.generateChunks).not.toHaveBeenCalled();
        expect(llmProxyService.generateEmbeddings).not.toHaveBeenCalled();
        expect(prismaService.$transaction).not.toHaveBeenCalled();
      },
    );

    it('writes nothing when no chunk has text', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.DESCRIPTION, text: ' ' },
      ]);

      await expect(service.writeChunks(versionId)).resolves.toBe(0);

      expect(llmProxyService.generateEmbeddings).not.toHaveBeenCalled();
      expect(prismaService.$transaction).not.toHaveBeenCalled();
    });

    it('logs an embedding failure without throwing and keeps the old chunks', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
      ]);
      llmProxyService.generateEmbeddings.mockRejectedValue(
        new Error('Embedding generation failed: Bedrock unavailable'),
      );

      await expect(
        service.generateChunkedEmbeddingsAsync(versionId),
      ).resolves.toBeUndefined();

      expect(prismaService.$transaction).not.toHaveBeenCalled();
      expect(loggerService.error).toHaveBeenCalledWith(
        `Failed to write chunked embeddings for version ${versionId}: Embedding generation failed: Bedrock unavailable`,
        expect.any(String),
      );
    });

    it('logs a database failure without throwing', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
      ]);
      llmProxyService.generateEmbeddings.mockResolvedValue([vector(1)]);
      prismaService.$transaction.mockRejectedValue(
        new Error('Connection lost'),
      );

      await expect(
        service.generateChunkedEmbeddingsAsync(versionId),
      ).resolves.toBeUndefined();

      expect(loggerService.error).toHaveBeenCalledWith(
        `Failed to write chunked embeddings for version ${versionId}: Connection lost`,
        expect.any(String),
      );
    });

    it('throws from writeChunks, for callers that handle the failure', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
      ]);
      llmProxyService.generateEmbeddings.mockRejectedValue(
        new Error('Embedding generation failed: Bedrock unavailable'),
      );

      await expect(service.writeChunks(versionId)).rejects.toThrow(
        'Bedrock unavailable',
      );
      expect(loggerService.error).not.toHaveBeenCalled();
    });
  });
});
