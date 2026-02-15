import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { ProfileEmbeddingService } from '../services/profile-embedding.service';
import { ProfileSemanticSearchService } from '../services/profile-semantic-search.service';
import { PrismaService } from '../../database/prisma.service';

/**
 * Test script for chunked embeddings
 * Usage: npx ts-node -r tsconfig-paths/register src/profile-data/scripts/test-chunked-embeddings.ts
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule);

  const prisma = app.get(PrismaService);
  const embeddingService = app.get(ProfileEmbeddingService);
  const searchService = app.get(ProfileSemanticSearchService);

  const userId = 'auth0|69838bec1c96cf012d3d07dd';

  console.log('='.repeat(80));
  console.log('CHUNKED EMBEDDINGS TEST');
  console.log('='.repeat(80));
  console.log(`User ID: ${userId}\n`);

  // Step 1: Get all active profile items for the user
  console.log('Step 1: Fetching active profile items...');
  const profileItems = await prisma.profileItemVersion.findMany({
    where: {
      auth0_user_id: userId,
      status: 'ACTIVE',
    },
    select: {
      id: true,
      canonical_id: true,
      section_type: true,
      version: true,
      data: true,
    },
    orderBy: {
      section_type: 'asc',
    },
  });

  console.log(`Found ${profileItems.length} active profile items\n`);

  // Step 2: Generate chunked embeddings for each item
  console.log('Step 2: Generating chunked embeddings...');
  let totalChunks = 0;

  for (const item of profileItems) {
    console.log(
      `\nProcessing: ${item.section_type} (${item.canonical_id.substring(0, 8)}...)`,
    );

    try {
      // Generate chunked embeddings
      await embeddingService.generateChunkedEmbeddingsAsync(item.id);

      // Count chunks created
      const chunkCount = await prisma.profileItemChunk.count({
        where: { version_id: item.id },
      });

      totalChunks += chunkCount;
      console.log(`  ✓ Generated ${chunkCount} chunks`);

      // Show chunk details
      const chunks = await prisma.profileItemChunk.findMany({
        where: { version_id: item.id },
        select: {
          chunk_type: true,
          chunk_text: true,
        },
        orderBy: { chunk_index: 'asc' },
      });

      chunks.forEach((chunk, idx) => {
        const preview =
          chunk.chunk_text.length > 60
            ? chunk.chunk_text.substring(0, 60) + '...'
            : chunk.chunk_text;
        console.log(`    ${idx + 1}. [${chunk.chunk_type}] ${preview}`);
      });
    } catch (error) {
      console.error(
        `  ✗ Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  console.log(`\n✓ Total chunks generated: ${totalChunks}\n`);

  // Step 3: Test search queries
  console.log('='.repeat(80));
  console.log('Step 3: Testing search queries...\n');

  const testQueries = [
    'TypeScript React development',
    'AI LLM integration',
    'Backend Node.js API',
    'Full stack developer',
    'Machine learning',
  ];

  for (const query of testQueries) {
    console.log(`\nQuery: "${query}"`);
    console.log('-'.repeat(80));

    try {
      const results = await searchService.searchProfileChunked(
        userId,
        query,
        5,
      );

      if (results.length === 0) {
        console.log('  No results found');
      } else {
        results.forEach((result, idx) => {
          const similarity = (result.similarity * 100).toFixed(1);
          console.log(
            `\n  ${idx + 1}. [${result.section_type}] ${similarity}% similarity`,
          );

          // Show matched chunks
          const matchedChunks = result.matched_chunks as Array<{
            chunk_type: string;
            chunk_text: string;
            similarity: number;
          }>;

          if (matchedChunks && Array.isArray(matchedChunks)) {
            matchedChunks.slice(0, 3).forEach((chunk) => {
              const chunkSimilarity = (chunk.similarity * 100).toFixed(1);
              const preview =
                chunk.chunk_text.length > 50
                  ? chunk.chunk_text.substring(0, 50) + '...'
                  : chunk.chunk_text;
              console.log(
                `     - [${chunk.chunk_type}] ${chunkSimilarity}%: ${preview}`,
              );
            });
          }
        });
      }
    } catch (error) {
      console.error(
        `  ✗ Search error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  console.log('\n' + '='.repeat(80));
  console.log('Test complete!');
  console.log('='.repeat(80));

  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
