import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';

/**
 * Schema for a single extracted fact item
 */
const extractedFactItemSchema = z.object({
  canonical_id: z
    .string()
    .optional()
    .describe(
      'The canonical ID of the specific item (required for multi-item sections like experience, education)',
    ),
  metadata: z
    .record(z.unknown())
    .describe(
      'Extracted facts as key-value pairs (skills, technologies, metrics, qualities)',
    ),
});

/**
 * Schema for extracted facts (metadata only)
 * FactExtractor ONLY extracts metadata/facts, NOT basic fields
 * Facts are: skills, technologies, metrics, qualities extracted FROM descriptions
 *
 * Supports both single-item sections (about_me, skills_summary) and batch processing
 * for multi-item sections (experience, education, etc.)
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
    .array(extractedFactItemSchema)
    .describe(
      'Array of extracted facts. For single-item sections (about_me, skills_summary), pass one item. For multi-item sections (experience, education, etc.), you can pass multiple items in one call for efficiency.',
    ),
});

type ExtractedFacts = z.infer<typeof extractedFactsSchema>;

/**
 * Tool for FactExtractor to store extracted facts (metadata) in shared_context
 * This allows ProfileCurator to access the metadata when creating/updating profile items
 *
 * Flow:
 * 1. FactExtractor reads text/PDF and extracts ONLY metadata/facts
 * 2. FactExtractor calls this tool with extracted facts (supports batch processing)
 *    - Single-item sections (about_me, skills_summary): Pass 1 item
 *    - Multi-item sections (experience, education, etc.): Can pass multiple items in one call
 * 3. Tool stores facts in shared_context.extracted_facts (accumulated as array)
 * 4. ProfileCurator reads text + shared_context.extracted_facts
 * 5. ProfileCurator creates items with basic fields (from text) + metadata (from FactExtractor)
 */
export class StoreExtractedFactsTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'store_extracted_facts_tool',
      description:
        'Store extracted facts (metadata) in shared context for ProfileCurator to use. Facts are: skills, technologies, metrics, qualities extracted from descriptions. For multi-item sections (experience, education, etc.), you can pass multiple items in one call for efficiency. You should present the extracted facts to the user BEFORE calling this tool.',
      schema: extractedFactsSchema,
      func: async (args: ExtractedFacts) => {
        const totalFactCount = args.items.reduce(
          (sum, item) => sum + Object.keys(item.metadata).length,
          0,
        );
        const itemCount = args.items.length;

        // Transform items to include section_type for each
        const factsWithSection = args.items.map((item) => ({
          section_type: args.section_type,
          canonical_id: item.canonical_id,
          metadata: item.metadata,
        }));

        // Return simple confirmation and the facts to be stored in shared_context
        // The tool node will extract shared_context and merge it into state
        return JSON.stringify({
          summary: `Successfully stored ${totalFactCount} facts across ${itemCount} item(s) for ${args.section_type}.`,
          shared_context: {
            extracted_facts: factsWithSection,
          },
        });
      },
    });
  }
}
