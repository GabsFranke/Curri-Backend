import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileSemanticSearchService } from '../../../profile-data/services/profile-semantic-search.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { ProfileItemFormatter } from './profile-item-formatter.util';

export class SearchProfileTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private readonly searchService: ProfileSemanticSearchService,
    private readonly userId: string,
  ) {
    super({
      name: 'search_profile',
      description: `Search the user's profile items by semantic meaning. Finds experiences, skills, projects, and other profile data matching your query.

Use this when you need to:
- Find specific experiences or skills ("Python backend experience")
- Locate projects or certifications ("machine learning projects", "AWS certifications")
- Check for duplicates before creating new items
- Answer user questions about their profile

Search for concepts, skills, and technologies - not job titles or company names.

Returns: List of matching profile items with similarity scores.`,
      schema: z.object({
        query: z
          .string()
          .describe(
            'Natural language search query describing what to find. Examples: "Python backend experience", "machine learning projects", "AWS certifications". Focus on skills, technologies, and work types.',
          ),
        limit: z
          .number()
          .optional()
          .default(10)
          .describe('Maximum results (default 10, max 50)'),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Example: "Searching for Python backend experience in your profile"',
          ),
      }),
      func: async ({ query, limit = 10 }) => {
        try {
          // Ensure types are correct
          const queryStr = String(query);
          const limitNum = Math.min(Number(limit), 50);

          this.logger.debug(
            `SearchProfileTool: Searching for "${queryStr}" (limit: ${limitNum})`,
          );

          const results = await this.searchService.searchProfile(
            this.userId,
            queryStr,
            limitNum,
          );

          if (results.length === 0) {
            return 'No matching profile items found. Try a different query or use traditional profile reading tools.';
          }

          return this.formatResults(results);
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `SearchProfileTool failed for query: "${String(query)}"`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Search failed: ${getErrorMessage(error)}. Please use traditional profile reading tools instead.`;
        }
      },
    });
    this.logger.setContext(SearchProfileTool.name);
  }

  private formatResults(
    results: Array<{
      similarity: number;
      section_type: string;
      data: Record<string, unknown>;
    }>,
  ): string {
    const formatted = results
      .map((r, i) => {
        const similarity = (r.similarity * 100).toFixed(1);
        const itemSummary = ProfileItemFormatter.formatItemData(
          r.data,
          r.section_type,
        );

        return `${i + 1}. [${r.section_type}] (${similarity}% match)
${itemSummary}
---`;
      })
      .join('\n');

    return `Found ${results.length} matching items:\n\n${formatted}`;
  }
}
