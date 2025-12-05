import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

/**
 * Schema for a single tailored section item
 */
const tailoredItemSchema = z.object({
  section_key: z
    .enum([
      'summary',
      'experience',
      'education',
      'skills',
      'projects',
      'certifications',
      'awards',
      'publications',
      'volunteer_experience',
      'languages',
    ])
    .describe('The CV section this item belongs to'),
  item_index: z
    .number()
    .optional()
    .describe(
      'Index of the item in array sections (e.g., experience[0]). Omit for single-item sections like summary.',
    ),
  content: z.record(z.any()).describe('Tailored content for this item'),
});

/**
 * Schema for tailored content data payload
 */
const tailoredContentDataSchema = z.object({
  cv_title: z
    .string()
    .describe('Title for the CV (e.g., "Senior Software Engineer at TechCorp")'),
  target_role: z.string().describe('The job title being applied for'),
  job_description_reference: z
    .string()
    .optional()
    .describe('Job posting URL or reference text'),
  sections: z
    .array(tailoredItemSchema)
    .describe('Array of tailored section items with optimized content'),
  tailoring_notes: z
    .string()
    .optional()
    .describe(
      'Notes about the tailoring approach and key optimizations applied',
    ),
});

/**
 * Tool for ContentTailor to send tailored content to CvAssembler
 *
 * Flow:
 * 1. ContentTailor receives job analysis from conversation history
 * 2. ContentTailor fetches profile data using READ tools
 * 3. ContentTailor generates tailored content based on job requirements and profile facts
 * 4. ContentTailor calls this tool with all tailored content
 * 5. Tool creates a message and stores it in state.specialist_messages
 * 6. CvAssembler receives the message and creates/populates the CV
 */
export const sendTailoredContentTool = createSendMessageTool(
  'send_tailored_content',
  'content_tailor',
  'cv_assembler',
  'tailored_content',
  tailoredContentDataSchema,
  'Send tailored CV content for assembly. ' +
    'Include all optimized sections with content built from profile facts and job requirements. ' +
    'Present a summary to the user BEFORE calling this tool.',
);
