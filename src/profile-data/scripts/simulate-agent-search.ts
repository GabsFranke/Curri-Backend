import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { ProfileSemanticSearchService } from '../services/profile-semantic-search.service';

/**
 * Script to simulate exactly what the agent sees when using search_profile tool
 *
 * Usage:
 * npx ts-node -r tsconfig-paths/register src/profile-data/scripts/simulate-agent-search.ts
 *
 * This shows the EXACT output format that agents receive from the search_profile tool
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const searchService = app.get(ProfileSemanticSearchService);

  const userId = 'auth0|69838bec1c96cf012d3d07dd';

  console.log('='.repeat(80));
  console.log('AGENT SEARCH TOOL SIMULATION');
  console.log('='.repeat(80));
  console.log(`User ID: ${userId}\n`);
  console.log(
    'This shows EXACTLY what the agent sees when calling search_profile tool\n',
  );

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
      min_similarity: 0.5, // With filtering
    },
    {
      query: 'Full stack developer',
      limit: 3,
      min_similarity: 0.0,
    },
  ];

  for (const { query, limit, min_similarity } of testQueries) {
    console.log('\n' + '='.repeat(80));
    console.log(`AGENT TOOL CALL: search_profile`);
    console.log('='.repeat(80));
    console.log(`Parameters:`);
    console.log(`  query: "${query}"`);
    console.log(`  limit: ${limit}`);
    console.log(`  min_similarity: ${min_similarity}`);
    console.log('\n' + '-'.repeat(80));
    console.log('TOOL OUTPUT (what agent receives):');
    console.log('-'.repeat(80));

    try {
      // This is the CURRENT implementation (single embeddings)
      const results = await searchService.searchProfile(userId, query, limit);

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
        // Format exactly as the tool does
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

    console.log('\n');
  }

  console.log('='.repeat(80));
  console.log('SIMULATION COMPLETE');
  console.log('='.repeat(80));
  console.log('\nNOTE: This shows the CURRENT output using single embeddings.');
  console.log(
    'After updating the tool to use chunked embeddings, the similarity',
  );
  console.log('scores will be higher and more accurate.');
  console.log(
    '\nRun simulate-agent-search-chunked.ts to see the improved output.',
  );

  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
