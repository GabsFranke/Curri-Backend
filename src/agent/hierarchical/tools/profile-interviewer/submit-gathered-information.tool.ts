import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

/**
 * Schema for a single gathered data entry
 */
const gatheredDataEntrySchema = z.object({
  raw_text: z
    .string()
    .describe(
      'The user\'s narrative response containing information about this profile item',
    ),
  context: z
    .string()
    .optional()
    .describe(
      'Additional context about this entry (e.g., "their current role", "most recent education", "primary skill area")',
    ),
});

/**
 * Schema for gathered information data payload
 */
const gatheredInformationDataSchema = z.object({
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
    .describe('The profile section this information belongs to'),
  gathered_data: z
    .array(gatheredDataEntrySchema)
    .describe(
      'Array of narrative responses from the user. Can contain multiple entries for batch processing.',
    ),
});

/**
 * Tool for ProfileInterviewer to submit gathered information to FactExtractor
 *
 * Flow:
 * 1. ProfileInterviewer asks questions and gathers narrative responses from user
 * 2. ProfileInterviewer calls this tool with all gathered information
 * 3. Tool creates a message and stores it in state.specialist_messages
 * 4. FactExtractor receives the message automatically injected in its system prompt
 * 5. FactExtractor extracts facts from the narrative text
 * 6. ProfileCurator stores the structured data in the database
 */
export const submitGatheredInformationTool = createSendMessageTool(
  'submit_gathered_information',
  'profile_interviewer',
  'fact_extractor',
  'gathered_information',
  gatheredInformationDataSchema,
  'Submit all information gathered from the user during conversation. ' +
    'Use this when you\'ve finished gathering information about one or more profile sections. ' +
    'The information will be passed to FactExtractor for processing.',
);
