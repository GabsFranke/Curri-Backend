/**
 * End-to-End Tests for Profile Semantic Search Feature
 *
 * These tests validate the complete workflow from profile creation
 * through chunk embedding generation, against a real database and Bedrock.
 * They create and delete an app user and call Bedrock, so they run only
 * against the throwaway database named by PROFILE_SEARCH_E2E_DATABASE_URL
 * (with the AWS variables set), and every test returns at once without it:
 *
 *   PROFILE_SEARCH_E2E_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/profile-data/semantic-search-e2e.spec.ts --coverage=false
 *
 * DATABASE_URL is never used.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ProfileVersionService } from './profile-version.service';
import { ProfileEmbeddingService } from './services/profile-embedding.service';
import { ProfileSemanticSearchService } from './services/profile-semantic-search.service';
import { ProfileChunkGeneratorService } from './services/profile-chunk-generator.service';
import { PrismaService } from '../database/prisma.service';
import { LlmProxyService } from '../llm-proxy/llm-proxy.service';
import { DatabaseModule } from '../database/database.module';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';
import { ConfigModule } from '@nestjs/config';
import {
  ProfileItemStatus,
  CreatorType,
  SectionType,
  PrismaClient,
} from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import { LoggerModule } from '../logger/logger.module';
import llmConfig from '../models-config/llm.config';

const E2E_DB_URL = process.env.PROFILE_SEARCH_E2E_DATABASE_URL;
if (
  E2E_DB_URL !== undefined &&
  !/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(E2E_DB_URL)
) {
  throw new Error(
    'PROFILE_SEARCH_E2E_DATABASE_URL must name the throwaway 5899 curri_jobs_test database',
  );
}

describe('Semantic Search E2E Tests', () => {
  let module: TestingModule | undefined;
  let profileVersionService: ProfileVersionService;
  let prisma: PrismaService;
  let llmProxyService: LlmProxyService;

  const testUserId = 'test-user-semantic-search-e2e';

  /** The chunk rows of a version, oldest index first. */
  const chunksOf = (versionId: string) =>
    prisma.$queryRaw<
      Array<{ chunk_type: string; chunk_text: string; embedded: boolean }>
    >`
      SELECT chunk_type::text, chunk_text, content_embedding IS NOT NULL AS embedded
      FROM user_content.profile_item_chunks
      WHERE version_id = ${versionId}
      ORDER BY chunk_index
    `;

  beforeAll(async () => {
    if (!E2E_DB_URL) {
      return;
    }

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [llmConfig] }),
        DatabaseModule,
        LlmProxyModule,
        LoggerModule,
      ],
      providers: [
        ProfileVersionService,
        ProfileEmbeddingService,
        ProfileSemanticSearchService,
        ProfileChunkGeneratorService,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(new PrismaClient({ adapter: prismaAdapter(E2E_DB_URL) }))
      .compile();

    profileVersionService = module.get<ProfileVersionService>(
      ProfileVersionService,
    );
    prisma = module.get<PrismaService>(PrismaService);
    llmProxyService = module.get<LlmProxyService>(LlmProxyService);

    // Profile items belong to an app user.
    await prisma.appUser.upsert({
      where: { auth0_user_id: testUserId },
      create: {
        auth0_user_id: testUserId,
        email: `${testUserId}@e2e.local`,
      },
      update: {},
    });
  });

  afterAll(async () => {
    if (!module) {
      return;
    }

    // Cleanup test data (versions and their chunks cascade)
    try {
      await prisma.appUser.deleteMany({
        where: { auth0_user_id: testUserId },
      });
    } finally {
      await prisma.$disconnect();
      await module.close();
    }
  });

  beforeEach(async () => {
    if (!E2E_DB_URL) {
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
      if (!E2E_DB_URL) {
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

      // Verify one embedded chunk per piece of the item
      const chunks = await chunksOf(result.id);
      expect(chunks.map((chunk) => chunk.chunk_text)).toEqual([
        'Tech Corp',
        experienceData.description,
        ...experienceData.highlights,
      ]);
      expect(chunks.every((chunk) => chunk.embedded)).toBe(true);
    }, 30000); // Increased timeout for async operations

    it('should generate embeddings when promoting draft to active', async () => {
      if (!E2E_DB_URL) {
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

      // Verify no chunks for draft
      expect(await chunksOf(draftResult.id)).toEqual([]);

      // Promote to ACTIVE
      await profileVersionService.promoteDraftToActive({
        userId: testUserId,
        versionId: draftResult.id,
      });

      // Wait for async embedding generation
      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verify chunks were written after promotion
      const activeVersion = await prisma.profileItemVersion.findUnique({
        where: { id: draftResult.id },
      });
      expect(activeVersion!.status).toBe(ProfileItemStatus.ACTIVE);

      const chunks = await chunksOf(draftResult.id);
      expect(chunks.length).toBeGreaterThan(0);
      expect(chunks.every((chunk) => chunk.embedded)).toBe(true);
    }, 30000);

    it('should generate embeddings when updating an ACTIVE item', async () => {
      if (!E2E_DB_URL) {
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

      expect((await chunksOf(createResult.id)).length).toBeGreaterThan(0);

      // Update the item
      const updatedData = {
        ...initialData,
        description:
          'Updated description with new technologies: Python, Django, PostgreSQL',
      };

      const updateResult = await profileVersionService.updateListItem({
        userId: testUserId,
        canonicalId: createResult.canonical_id,
        data: updatedData,
        createdBy: CreatorType.USER,
      });

      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verify the new version has its own chunks, with the new description
      const updatedChunks = await chunksOf(updateResult.id);
      expect(updatedChunks.map((chunk) => chunk.chunk_text)).toContain(
        updatedData.description,
      );
      expect(updatedChunks.every((chunk) => chunk.embedded)).toBe(true);
    }, 40000);

    it('should handle embedding generation failures gracefully', async () => {
      if (!E2E_DB_URL) {
        return;
      }

      // Mock LLM service to throw an error
      const spy = jest
        .spyOn(llmProxyService, 'generateEmbeddings')
        .mockRejectedValue(new Error('Bedrock service unavailable'));

      // Create an ACTIVE item - should succeed despite embedding failure
      const experienceData = {
        company: 'Test Company',
        position: 'Engineer',
        location: 'Boston',
        startDate: '2021-01-01',
        description: 'Test description',
      };

      try {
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

        // Verify no chunks were written (generation failed)
        expect(spy).toHaveBeenCalled();
        expect(await chunksOf(result.id)).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    }, 20000);
  });
});
