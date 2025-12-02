import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';

/**
 * Schema for a single fact category
 * Flexible structure that can represent any type of extracted fact
 */
const factCategorySchema = z.object({
  category: z
    .string()
    .describe(
      'Fact category name (e.g., "skills", "technologies", "metrics", "qualities", "languages", "certifications", etc.)',
    ),
  items: z
    .array(z.string())
    .optional()
    .describe(
      'Simple array of strings for list-based facts (e.g., ["Python", "Docker", "AWS"])',
    ),
  structured_items: z
    .array(
      z.object({
        key: z.string().describe('Item key/name'),
        value: z.string().describe('Item value'),
      }),
    )
    .optional()
    .describe(
      'Array of key-value pairs for structured facts (e.g., [{"key": "team_size", "value": "5"}])',
    ),
});

/**
 * Schema for a single item's extracted facts
 */
const itemFactsSchema = z.object({
  canonical_id: z
    .string()
    .optional()
    .describe(
      'The canonical ID of the specific item (required for multi-item sections like experience, education). Leave empty for single-item sections (about_me, skills_summary).',
    ),
  facts: z
    .array(factCategorySchema)
    .describe(
      'Array of fact categories. Each category can contain either simple items (strings) or structured items (key-value pairs).',
    ),
});

/**
 * Schema for extracted facts (metadata only)
 * FactExtractor ONLY extracts metadata/facts, NOT basic fields
 * Facts are: skills, technologies, metrics, qualities extracted FROM descriptions
 */
const extractedFactsSchema = z.object({
  section_type: z
    .enum([
      'about_me',
      'skills_summary',
      'experience',
      'education',
      'skills',
      'projects',
      'certifications',
      'awards',
      'publications',
      'volunteer',
    ])
    .describe('The profile section these facts belong to'),
  items: z
    .array(itemFactsSchema)
    .describe(
      'Array of items with their extracted facts. Can contain multiple items for batch processing.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Storing extracted skills and technologies"',
    ),
});

type ExtractedFacts = z.infer<typeof extractedFactsSchema>;

/**
 * Tool for FactExtractor to store extracted facts (metadata) in shared_context
 * This allows ProfileCurator to access the metadata when creating/updating profile items
 *
 * Flow:
 * 1. FactExtractor reads text/PDF and extracts ONLY metadata/facts
 * 2. FactExtractor calls this tool with extracted facts (one call per item)
 *    - Single-item sections (about_me, skills_summary): canonical_id is null
 *    - Multi-item sections (experience, education, etc.): canonical_id identifies the item
 * 3. Tool stores facts in shared_context.extracted_facts (accumulated as array)
 * 4. ProfileCurator reads text + shared_context.extracted_facts
 * 5. ProfileCurator creates items with basic fields (from text) + metadata (from FactExtractor)
 */
export class StoreExtractedFactsTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'store_extracted_facts_tool',
      description:
        'Store extracted facts (metadata) in shared context for ProfileCurator to use. Extract skills, technologies, metrics, qualities, and languages from descriptions. Can store facts for multiple items in a single call. For multi-item sections (experience, education, etc.), provide canonical_id for each item. Present the extracted facts to the user BEFORE calling this tool.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: extractedFactsSchema,
      func: async (args: ExtractedFacts & { user_facing_msg?: string }) => {
        const userFacingMsg = args.user_facing_msg;
        
        interface FactEntry {
          section_type: string;
          canonical_id?: string;
          metadata: Record<string, unknown>;
        }
        
        const factEntries: FactEntry[] = args.items.map((item) => {
          // Build metadata object from fact categories
          const metadata: Record<string, unknown> = {};

          item.facts.forEach((factCategory) => {
            const categoryName = factCategory.category;

            // Use simple items if provided
            if (factCategory.items && factCategory.items.length > 0) {
              metadata[categoryName] = factCategory.items;
            }
            // Use structured items if provided
            else if (
              factCategory.structured_items &&
              factCategory.structured_items.length > 0
            ) {
              // For structured items, store as array of objects or convert to record based on context
              // Store as array to preserve order and allow duplicate keys
              metadata[categoryName] = factCategory.structured_items;
            }
          });

          // Build the fact entry with proper structure for the reducer
          const entry: FactEntry = {
            section_type: args.section_type,
            metadata,
          };

          // Only include canonical_id if it's provided (multi-item sections)
          if (item.canonical_id) {
            entry.canonical_id = item.canonical_id;
          }

          return entry;
        });

        const totalItems = factEntries.length;
        const totalCategories = factEntries.reduce(
          (sum, entry) => sum + Object.keys(entry.metadata).length,
          0,
        );

        const itemSummary = totalItems === 1 ? `1 item` : `${totalItems} items`;

        // Return simple confirmation and the facts to be stored in shared_context
        // The state reducer will handle deduplication
        return JSON.stringify({
          summary: `Successfully stored ${totalCategories} fact categories for ${itemSummary} in ${args.section_type} section.`,
          shared_context: {
            extracted_facts: factEntries,
          },
          user_facing_msg: userFacingMsg,
        });
      },
    });
  }
}
