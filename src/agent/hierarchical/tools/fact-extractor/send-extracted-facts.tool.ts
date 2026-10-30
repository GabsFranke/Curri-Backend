import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';
import { highlightEvidenceSchema } from '../../../../profile-data/schemas/item-metadata.schema';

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
      'The canonical ID of the profile item (if it exists in the database). ' +
        'Include this when extracting facts from existing profile items. ' +
        'Omit this when extracting facts from new items (file imports, items not yet created).',
    ),
  facts: z
    .array(factCategorySchema)
    .describe(
      'Array of fact categories extracted from this specific item. ' +
        'Each category can contain either simple items (strings) or structured items (key-value pairs).',
    ),
  evidence: z
    .array(highlightEvidenceSchema)
    .optional()
    .describe(
      "One entry per highlight of this item that shows skills or proves a number: highlight is the 0-based index into the item's existing highlights, " +
        'skills are the skills that highlight shows, metric is the number it proves (only when the highlight contains a number). ' +
        'Omit when the item has no highlights.',
    ),
});

/**
 * Schema for extracted facts data payload
 * FactExtractor ONLY extracts metadata/facts, NOT basic fields
 * Facts are: skills, technologies, metrics, qualities extracted FROM descriptions
 *
 * CRITICAL: Each object in the items array represents ONE profile item (one job, one degree, one project).
 * Do not mix facts from different items - keep them organized by their source.
 */
const extractedFactsDataSchema = z.object({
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
      'Array of items with their extracted facts. ' +
        'CRITICAL: Each object = facts from ONE profile item. ' +
        'Can contain multiple items for batch processing (e.g., all experience entries in one call).',
    ),
});

/**
 * Tool for FactExtractor to send extracted facts to multiple specialists
 *
 * Flow:
 * 1. FactExtractor reads text and extracts ONLY metadata/facts
 * 2. FactExtractor calls this tool with extracted facts
 *    - Include canonical_id if the item exists in the database (updating existing item)
 *    - Omit canonical_id if the item is new (file import, not yet created)
 *    - CRITICAL: Each object in items array = facts from ONE item (one job, one degree, etc.)
 * 3. Tool creates messages and stores them in state.specialist_messages
 * 4. Recipients (ProfileCurator, ProfileTailor) receive the messages automatically injected in their system prompts
 * 5. ProfileCurator creates/updates items with basic fields + metadata
 * 6. ProfileTailor uses facts to enhance descriptions and generate highlights
 */
export const sendExtractedFactsTool = createSendMessageTool(
  'store_extracted_facts',
  'fact_extractor',
  ['profile_curator', 'profile_tailor'], // Multiple recipients
  'extracted_facts',
  extractedFactsDataSchema,
  'Store extracted facts (skills, technologies, metrics, qualities, languages) for profile building and enhancement. ' +
    'Extract metadata from text and store for later use. ' +
    'CRITICAL: Each item in the array represents ONE profile item - keep facts organized by their source. ' +
    'Present the extracted facts to the user BEFORE calling this tool.',
);
