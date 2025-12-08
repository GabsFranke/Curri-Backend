import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';
import {
  AboutMeSchema,
  ExperienceItemSchema,
  EducationItemSchema,
  ProjectItemSchema,
  SkillsSchema,
  CertificationItemSchema,
  AwardItemSchema,
  PublicationItemSchema,
  VolunteerExperienceItemSchema,
  LanguageItemSchema,
} from '../../../schemas/cv-preview-content.schema';
import { VALID_SECTION_KEYS_TUPLE } from '../../../schemas/section-visibility.schema';

/**
 * Schema for summary section content
 */
const SummaryContentSchema = z.object({
  text: z.string().describe('Professional summary text'),
});

/**
 * Union type for all possible section content types
 */
const SectionContentSchema = z.union([
  AboutMeSchema,
  SummaryContentSchema,
  ExperienceItemSchema,
  EducationItemSchema,
  ProjectItemSchema,
  SkillsSchema,
  CertificationItemSchema,
  AwardItemSchema,
  PublicationItemSchema,
  VolunteerExperienceItemSchema,
  LanguageItemSchema,
]);

/**
 * Schema for a single tailored section item
 */
const tailoredItemSchema = z.object({
  section_key: z
    .enum(VALID_SECTION_KEYS_TUPLE)
    .describe('The CV section this item belongs to'),
  item_index: z
    .number()
    .optional()
    .describe(
      'Index of the item in array sections (e.g., experience[0]). Omit for single-item sections like about_me, summary, or skills.',
    ),
  content: SectionContentSchema.describe(
    'Tailored content matching the exact schema for this section type',
  ),
});

/**
 * Schema for tailored content data payload
 */
const tailoredContentDataSchema = z
  .object({
    cv_title: z
      .string()
      .describe(
        'Title for the CV (e.g., "Senior Software Engineer at TechCorp")',
      ),
    target_role: z.string().describe('The job title being applied for'),
    job_description_reference: z
      .string()
      .optional()
      .describe('Job posting URL or reference text'),
    sections: z
      .array(tailoredItemSchema)
      .describe('Array of tailored section items with optimized content'),
    section_metadata: z
      .array(
        z.object({
          section: z
            .string()
            .describe('Section name (e.g., experience, education)'),
          title: z.string().describe('Custom title for the section'),
        }),
      )
      .optional()
      .describe(
        'Optional custom section titles (e.g., [{ section: "experience", title: "Professional Experience" }])',
      ),
    tailoring_notes: z
      .string()
      .optional()
      .describe(
        'Notes about the tailoring approach and key optimizations applied',
      ),
  })
  .refine(
    (data) => {
      const sectionKeys = data.sections.map((s) => s.section_key);
      return (
        sectionKeys.includes('about_me') && sectionKeys.includes('summary')
      );
    },
    {
      message:
        'sections array must include both "about_me" and "summary" sections',
    },
  );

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
