import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

/**
 * Schema for a single item's enhanced content
 */
const enhancedItemSchema = z.object({
  canonical_id: z
    .string()
    .optional()
    .describe(
      'The canonical ID of the specific item (required for multi-item sections like experience, education). Leave empty for single-item sections (about_me, skills_summary).',
    ),
  enhanced_description: z
    .string()
    .optional()
    .describe(
      'Improved version of the description with stronger action verbs, better clarity, and emphasized impact. Optional if only adding highlights.',
    ),
  highlights: z
    .array(z.string())
    .optional()
    .describe(
      'Array of compelling, achievement-focused bullet points (1-2 lines each). Optional if only improving description.',
    ),
  enhancement_notes: z
    .string()
    .optional()
    .describe(
      'Brief explanation of what was improved (e.g., "Added metrics, strengthened verbs, emphasized leadership"). Optional, for user context.',
    ),
});

/**
 * Schema for tailored profile data payload
 * ProfileTailor enhances descriptions and generates highlights
 */
const tailoredProfileDataSchema = z.object({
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
    .describe('The profile section these enhancements belong to'),
  items: z
    .array(enhancedItemSchema)
    .describe(
      'Array of items with their enhanced content. Can contain multiple items for batch processing.',
    ),
});

/**
 * Tool for ProfileTailor to send enhanced profile data to ProfileCurator
 *
 * Flow:
 * 1. ProfileTailor receives profile data with descriptions and facts from FactExtractor
 * 2. ProfileTailor enhances descriptions, generates highlights, ensures quality
 * 3. ProfileTailor calls this tool with enhanced content
 *    - Single-item sections (about_me, skills_summary): canonical_id is optional
 *    - Multi-item sections (experience, education, etc.): canonical_id identifies the item
 * 4. Tool creates a message and stores it in state.specialist_messages
 * 5. ProfileCurator receives the message automatically injected in its system prompt
 * 6. ProfileCurator updates items with enhanced descriptions and highlights
 */
export const sendTailoredProfileDataTool = createSendMessageTool(
  'send_tailored_profile_data',
  'profile_tailor',
  'profile_curator',
  'tailored_profile_data',
  tailoredProfileDataSchema,
  'Send enhanced profile content (improved descriptions and/or compelling highlights) to ProfileCurator for storage. ' +
    'Present the enhanced content to the user BEFORE calling this tool.',
);
