import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { ProfileSemanticSearchService } from '../services/profile-semantic-search.service';

/**
 * Script to simulate EXACTLY what the agent sees in production (no debug info)
 *
 * Usage:
 * npx ts-node -r tsconfig-paths/register src/profile-data/scripts/simulate-agent-search-production.ts
 *
 * This shows the EXACT production output - what agents actually receive
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false, // Suppress NestJS logs for cleaner output
  });
  const searchService = app.get(ProfileSemanticSearchService);

  const userId = 'auth0|69838bec1c96cf012d3d07dd';

  console.log('='.repeat(80));
  console.log('AGENT SEARCH TOOL - PRODUCTION OUTPUT');
  console.log('='.repeat(80));
  console.log(`User ID: ${userId}`);
  console.log('This is EXACTLY what the agent sees (no debug info)\n');

  // Test queries that an agent might use
  const testQueries = [
    {
      query: 'TypeScript React development',
      limit: 5,
      min_similarity: 0.0,
    },
    {
      query: 'AI LLM integration',
      limit: 5,
      min_similarity: 0.0,
    },
    {
      query: 'Backend Node.js API',
      limit: 5,
      min_similarity: 0.4, // Lower threshold to show results
    },
    {
      query: 'Full stack developer',
      limit: 3,
      min_similarity: 0.0,
    },
  ];

  for (const { query, limit, min_similarity } of testQueries) {
    console.log('\n' + '='.repeat(80));
    console.log(`TOOL CALL: search_profile`);
    console.log('='.repeat(80));
    console.log(`Input Parameters:`);
    console.log(`  query: "${query}"`);
    console.log(`  limit: ${limit}`);
    console.log(`  min_similarity: ${min_similarity}`);
    console.log('\n' + '-'.repeat(80));
    console.log('TOOL OUTPUT:');
    console.log('-'.repeat(80) + '\n');

    try {
      // Use chunked embeddings
      const results = await searchService.searchProfileChunked(
        userId,
        query,
        limit,
      );

      // Filter by minimum similarity if specified
      const filteredResults =
        min_similarity > 0
          ? results.filter((r) => r.similarity >= min_similarity)
          : results;

      if (filteredResults.length === 0) {
        if (min_similarity > 0) {
          console.log(
            `No profile items found with similarity >= ${(min_similarity * 100).toFixed(0)}%. Try lowering min_similarity or using traditional profile reading tools.`,
          );
        } else {
          console.log(
            'No matching profile items found. Try a different query or use traditional profile reading tools.',
          );
        }
      } else {
        // Format exactly as the tool does (NO debug info)
        const formatted = filteredResults
          .map((r, i) => {
            const similarity = (r.similarity * 100).toFixed(1);

            return `${i + 1}. [${r.section_type}] (${similarity}% match)
Canonical ID: ${r.canonical_id}
Data: ${JSON.stringify(r.data, null, 2)}
---`;
          })
          .join('\n');

        console.log(
          `Found ${filteredResults.length} matching items:\n\n${formatted}`,
        );
      }
    } catch (error) {
      console.error(
        `Search failed: ${error instanceof Error ? error.message : 'Unknown error'}. Please use traditional profile reading tools instead.`,
      );
    }
  }

  console.log('\n' + '='.repeat(80));
  console.log('END OF SIMULATION');
  console.log('='.repeat(80));

  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
