/**
 * End-to-End Tests for Profile Semantic Search Feature
 *
 * These tests validate the complete workflow from profile creation
 * through embedding generation to semantic search functionality.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ProfileVersionService } from './profile-version.service';
import { ProfileEmbeddingService } from './services/profile-embedding.service';
import { ProfileSemanticSearchService } from './services/profile-semantic-search.service';
import { PrismaService } from '../database/prisma.service';
import { LlmProxyService } from '../llm-proxy/llm-proxy.service';
import { DatabaseModule } from '../database/database.module';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';
import { ConfigModule } from '@nestjs/config';
import { ProfileItemStatus, CreatorType, SectionType } from '@prisma/client';
import { LoggerModule } from '../logger/logger.module';

// Mock PaddleService to avoid requiring PADDLE_API_KEY in tests
const mockPaddleService = {
  getSubscription: jest.fn(),
  updateSubscription: jest.fn(),
  cancelSubscription: jest.fn(),
};

describe('Semantic Search E2E Tests', () => {
  let module: TestingModule;
  let profileVersionService: ProfileVersionService;
  let prisma: PrismaService;
  let llmProxyService: LlmProxyService;
  let dbAvailable = false;

  const testUserId = 'test-user-semantic-search-e2e';

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DatabaseModule,
        LlmProxyModule,
        LoggerModule,
      ],
      providers: [
        ProfileVersionService,
        ProfileEmbeddingService,
        ProfileSemanticSearchService,
      ],
    }).compile();

    profileVersionService = module.get<ProfileVersionService>(
      ProfileVersionService,
    );
    prisma = module.get<PrismaService>(PrismaService);
    llmProxyService = module.get<LlmProxyService>(LlmProxyService);

    // Check if database is available
    try {
      await prisma.$connect();
      dbAvailable = true;
    } catch (error) {
      console.warn(
        'Database not available, skipping E2E tests:',
        error.message,
      );
      dbAvailable = false;
    }
  });

  afterAll(async () => {
    // Cleanup test data
    if (dbAvailable && prisma?.profileItemVersion) {
      try {
        await prisma.profileItemVersion.deleteMany({
          where: { auth0_user_id: testUserId },
        });
      } catch (error) {
        console.warn('Cleanup failed:', error.message);
      }
    }

    await module?.close();
  });

  beforeEach(async () => {
    if (!dbAvailable) {
      return;
    }

    // Clean up any existing test data
    try {
      await prisma.profileItemVersion.deleteMany({
        where: { auth0_user_id: testUserId },
      });
    } catch (error) {
      console.warn('Cleanup failed:', error.message);
    }
  });

  describe('12.1 Complete Embedding Generation Flow', () => {
    it('should generate embeddings when creating a new ACTIVE profile item', async () => {
      if (!dbAvailable) {
        console.log('Skipping test: Database not available');
        return;
      }

      // Create an ACTIVE experience item
      const experienceData = {
        company: 'Tech Corp',
        position: 'Senior Software Engineer',
        location: 'San Francisco, CA',
        startDate: '2020-01-01',
        endDate: '2023-12-31',
        description:
          'Led development of microservices architecture using Node.js and TypeScript',
        highlights: [
          'Improved system performance by 40%',
          'Mentored 5 junior developers',
        ],
      };

      const result = await profileVersionService.createListItem({
        userId: testUserId,
        sectionType: 'EXPERIENCE',
        data: experienceData,
        createdBy: CreatorType.USER,
      });

      // Wait for async embedding generation (give it a few seconds)
      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verify the item was created
      expect(result).toBeDefined();
      expect(result.status).toBe(ProfileItemStatus.ACTIVE);

      // Verify embedding was generated and stored
      const itemVersion = await prisma.profileItemVersion.findUnique({
        where: { id: result.id },
      });

      expect(itemVersion).toBeDefined();
      // Access content_embedding using bracket notation since it's an Unsupported type
      const embedding = (itemVersion as any).content_embedding as
        | number[]
        | null;
      expect(embedding).toBeDefined();
      expect(embedding).not.toBeNull();

      // Verify embedding has correct dimensions (1024 for Amazon Titan)
      expect(Array.isArray(embedding)).toBe(true);
      expect(embedding!.length).toBe(1024);
      expect(embedding!.every((val) => typeof val === 'number')).toBe(true);
    }, 30000); // Increased timeout for async operations

    it('should generate embeddings when promoting draft to active', async () => {
      if (!dbAvailable) {
        console.log('Skipping test: Database not available');
        return;
      }

      // Create a DRAFT item first
      const draftData = {
        company: 'Startup Inc',
        position: 'Full Stack Developer',
        location: 'Remote',
        startDate: '2019-01-01',
        endDate: '2020-12-31',
        description: 'Built React and Node.js applications',
      };

      const draftResult = await profileVersionService.createDraftVersion({
        userId: testUserId,
        sectionType: SectionType.EXPERIENCE,
        data: draftData,
        createdBy: CreatorType.AGENT,
      });

      // Verify no embedding for draft
      const itemVersion = await prisma.profileItemVersion.findUnique({
        where: { id: draftResult.id },
      });
      const draftEmbedding = (itemVersion as any).content_embedding;
      expect(draftEmbedding).toBeNull();

      // Promote to ACTIVE
      await profileVersionService.promoteDraftToActive({
        versionId: draftResult.id,
      });

      // Wait for async embedding generation
      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verify embedding was generated after promotion
      const activeVersion = await prisma.profileItemVersion.findUnique({
        where: { id: draftResult.id },
      });

      expect(activeVersion!.status).toBe(ProfileItemStatus.ACTIVE);
      const activeEmbedding = (activeVersion as any).content_embedding as
        | number[]
        | null;
      expect(activeEmbedding).toBeDefined();
      expect(activeEmbedding).not.toBeNull();

      expect(activeEmbedding!.length).toBe(1024);
    }, 30000);

    it('should generate embeddings when updating an ACTIVE item', async () => {
      if (!dbAvailable) {
        console.log('Skipping test: Database not available');
        return;
      }

      // Create an ACTIVE item
      const initialData = {
        company: 'Original Company',
        position: 'Developer',
        location: 'New York',
        startDate: '2018-01-01',
        endDate: '2019-12-31',
        description: 'Initial description',
      };

      const createResult = await profileVersionService.createListItem({
        userId: testUserId,
        sectionType: 'EXPERIENCE',
        data: initialData,
        createdBy: CreatorType.USER,
      });

      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Get initial embedding
      const initialVersion = await prisma.profileItemVersion.findUnique({
        where: { id: createResult.id },
      });
      const initialEmbedding = (initialVersion as any).content_embedding as
        | number[]
        | null;
      expect(initialEmbedding).toBeDefined();

      // Update the item
      const updatedData = {
        ...initialData,
        description:
          'Updated description with new technologies: Python, Django, PostgreSQL',
      };

      const updateResult = await profileVersionService.updateListItem({
        canonicalId: createResult.canonical_id,
        data: updatedData,
        createdBy: CreatorType.USER,
      });

      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verify new embedding was generated
      const updatedVersion = await prisma.profileItemVersion.findUnique({
        where: { id: updateResult.id },
      });
      const updatedEmbedding = (updatedVersion as any).content_embedding as
        | number[]
        | null;

      expect(updatedEmbedding).toBeDefined();
      expect(updatedEmbedding!.length).toBe(1024);

      // Embeddings should be different (content changed)
      expect(updatedEmbedding).not.toEqual(initialEmbedding);
    }, 40000);

    it('should handle embedding generation failures gracefully', async () => {
      if (!dbAvailable) {
        console.log('Skipping test: Database not available');
        return;
      }

      // Mock LLM service to throw an error
      const originalGenerateEmbedding = llmProxyService.generateEmbedding;
      jest
        .spyOn(llmProxyService, 'generateEmbedding')
        .mockRejectedValue(new Error('Bedrock service unavailable'));

      // Create an ACTIVE item - should succeed despite embedding failure
      const experienceData = {
        company: 'Test Company',
        position: 'Engineer',
        location: 'Boston',
        startDate: '2021-01-01',
        description: 'Test description',
      };

      const result = await profileVersionService.createListItem({
        userId: testUserId,
        sectionType: 'EXPERIENCE',
        data: experienceData,
        createdBy: CreatorType.USER,
      });

      // Wait for async embedding attempt
      await new Promise((resolve) => setTimeout(resolve, 3000));

      // Verify item was created successfully
      expect(result).toBeDefined();
      expect(result.status).toBe(ProfileItemStatus.ACTIVE);

      // Verify embedding is null (generation failed)
      const itemVersion = await prisma.profileItemVersion.findUnique({
        where: { id: result.id },
      });
      const embedding = (itemVersion as any).content_embedding;
      expect(embedding).toBeNull();

      // Restore original method
      llmProxyService.generateEmbedding = originalGenerateEmbedding;
    }, 20000);
  });
});
