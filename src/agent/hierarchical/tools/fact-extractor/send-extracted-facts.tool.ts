import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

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
 * Schema for extracted facts data payload
 * FactExtractor ONLY extracts metadata/facts, NOT basic fields
 * Facts are: skills, technologies, metrics, qualities extracted FROM descriptions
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
      'Array of items with their extracted facts. Can contain multiple items for batch processing.',
    ),
});

/**
 * Tool for FactExtractor to send extracted facts to ProfileCurator
 * 
 * Flow:
 * 1. FactExtractor reads text/PDF and extracts ONLY metadata/facts
 * 2. FactExtractor calls this tool with extracted facts
 *    - Single-item sections (about_me, skills_summary): canonical_id is optional
 *    - Multi-item sections (experience, education, etc.): canonical_id identifies the item
 * 3. Tool creates a message and stores it in state.specialist_messages
 * 4. ProfileCurator receives the message automatically injected in its system prompt
 * 5. ProfileCurator creates items with basic fields (from text) + metadata (from FactExtractor)
 */
export const sendExtractedFactsTool = createSendMessageTool(
  'store_extracted_facts',
  'fact_extractor',
  'profile_curator',
  'extracted_facts',
  extractedFactsDataSchema,
  'Store extracted facts (skills, technologies, metrics, qualities, languages) for profile building. ' +
    'Extract metadata from descriptions and store for later use. ' +
    'Present the extracted facts to the user BEFORE calling this tool.',
);
