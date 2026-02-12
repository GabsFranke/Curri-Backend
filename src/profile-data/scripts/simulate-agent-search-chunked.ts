import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { ProfileSemanticSearchService } from '../services/profile-semantic-search.service';

/**
 * Script to simulate what the agent will see with CHUNKED embeddings
 *
 * Usage:
 * npx ts-node -r tsconfig-paths/register src/profile-data/scripts/simulate-agent-search-chunked.ts
 *
 * This shows the IMPROVED output format with chunked embeddings
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const searchService = app.get(ProfileSemanticSearchService);

  const userId = 'auth0|69838bec1c96cf012d3d07dd';

  console.log('='.repeat(80));
  console.log('AGENT SEARCH TOOL SIMULATION (CHUNKED EMBEDDINGS)');
  console.log('='.repeat(80));
  console.log(`User ID: ${userId}\n`);
  console.log(
    'This shows what the agent will see after updating to chunked embeddings\n',
  );

  // Test queries that an agent might use
  const testQueries = [
    {
      query: 'TypeScript React development',
      limit: 5,
      min_similarity: 0.0,
      description: 'Looking for frontend development experience',
    },
    {
      query: 'AI LLM integration',
      limit: 5,
      min_similarity: 0.0,
      description: 'Searching for AI/ML experience',
    },
    {
      query: 'Backend Node.js API',
      limit: 5,
      min_similarity: 0.5,
      description: 'Backend development with filtering',
    },
    {
      query: 'Full stack developer',
      limit: 3,
      min_similarity: 0.0,
      description: 'General full-stack experience',
    },
  ];

  for (const { query, limit, min_similarity, description } of testQueries) {
    console.log('\n' + '='.repeat(80));
    console.log(`AGENT TOOL CALL: search_profile`);
    console.log('='.repeat(80));
    console.log(`Context: ${description}`);
    console.log(`Parameters:`);
    console.log(`  query: "${query}"`);
    console.log(`  limit: ${limit}`);
    console.log(`  min_similarity: ${min_similarity}`);
    console.log('\n' + '-'.repeat(80));
    console.log('TOOL OUTPUT (what agent receives):');
    console.log('-'.repeat(80));

    try {
      // This uses the NEW chunked embeddings implementation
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
        // Format exactly as the tool does
        const formatted = filteredResults
          .map((r, i) => {
            const similarity = (r.similarity * 100).toFixed(1);

            // Show matched chunks (this is additional info for debugging)
            let chunkInfo = '';
            if (r.matched_chunks) {
              const chunks = r.matched_chunks as Array<{
                chunk_type: string;
                chunk_text: string;
                similarity: number;
              }>;

              if (chunks && chunks.length > 0) {
                chunkInfo = '\n  Matched chunks:';
                chunks.slice(0, 3).forEach((chunk) => {
                  const chunkSim = (chunk.similarity * 100).toFixed(1);
                  const preview =
                    chunk.chunk_text.length > 60
                      ? chunk.chunk_text.substring(0, 60) + '...'
                      : chunk.chunk_text;
                  chunkInfo += `\n    - [${chunk.chunk_type}] ${chunkSim}%: ${preview}`;
                });
              }
            }

            return `${i + 1}. [${r.section_type}] (${similarity}% match)
Canonical ID: ${r.canonical_id}
Data: ${JSON.stringify(r.data, null, 2)}${chunkInfo}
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
  console.log('\nKEY IMPROVEMENTS WITH CHUNKED EMBEDDINGS:');
  console.log('1. Higher similarity scores (more accurate matching)');
  console.log('2. Shows which specific chunks matched (for debugging)');
  console.log('3. Better precision for focused queries');
  console.log('4. Metadata properly handled (recursive array extraction)');
  console.log('\nNOTE: The "Matched chunks" section is for debugging only.');
  console.log(
    'The agent sees the same format as before, just with better scores.',
  );

  await app.close();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
