import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

/**
 * Schema for a single skill or qualification
 */
const skillItemSchema = z.object({
  name: z.string().describe('Skill or qualification name'),
  importance: z
    .enum(['required_if_exists', 'preferred', 'implicit'])
    .describe('How critical this skill is for the role'),
  context: z
    .string()
    .optional()
    .describe('Additional context about how this skill is used in the role'),
});

/**
 * Schema for ATS keywords with variations
 */
const keywordSchema = z.object({
  primary: z.string().describe('Primary keyword or phrase'),
  variations: z
    .array(z.string())
    .optional()
    .describe('Alternative phrasings, synonyms, or related terms'),
  priority: z
    .enum(['high', 'medium', 'low'])
    .describe('Priority level for ATS optimization'),
});

/**
 * Schema for content quantity limits
 */
const contentLimitsSchema = z.object({
  max_experience_items: z
    .number()
    .optional()
    .describe(
      'Maximum number of experience items to include (typically 3 for 1-page, 4 for 2-page CV)',
    ),
  highlights_per_experience: z
    .object({
      most_recent: z
        .number()
        .describe('Bullets for most recent role (typically 4-5)'),
      second_most_recent: z
        .number()
        .describe('Bullets for second most recent role (typically 3-4)'),
      older_roles: z
        .number()
        .describe('Bullets for older roles (typically 2-3)'),
    })
    .optional()
    .describe(
      'Bullet point allocation per experience - more detail for recent roles, less for older',
    ),
  max_projects: z
    .number()
    .optional()
    .describe(
      'Maximum number of projects to include (0-1 for experienced, 1-2 for junior/career changers)',
    ),
  include_projects_if: z
    .enum(['recommended', 'if_adds_value', 'not_recommended'])
    .optional()
    .describe(
      'Job-based guidance for projects: recommended (entry-level/junior roles typically benefit from projects), if_adds_value (mid-level roles - include only if projects show skills not evident in work experience), not_recommended (senior roles - work history should be sufficient)',
    ),
  max_education_items: z
    .number()
    .optional()
    .describe(
      'Maximum number of education items to include (typically 1 - only highest/most relevant degree)',
    ),
  education_placement: z
    .enum(['top', 'bottom'])
    .optional()
    .describe(
      'Where to place education: top (0-2 years experience), bottom (3+ years experience)',
    ),
  prioritize_recent: z
    .boolean()
    .optional()
    .describe(
      'Whether to prioritize recent experiences over older ones (typically true)',
    ),
  target_length: z
    .enum(['1-page', '2-page'])
    .optional()
    .describe(
      'Target CV length - 1-page for 0-10 years experience (strict), 2-page for 10+ years only if necessary',
    ),
});

/**
 * Schema for tailoring recommendations
 */
const tailoringStrategySchema = z.object({
  emphasis_areas: z
    .array(z.string())
    .describe(
      'Job-based emphasis areas - what aspects are most important for this role (e.g., "technical depth", "leadership impact", "cross-functional collaboration")',
    ),
  content_angles: z
    .array(z.string())
    .describe(
      'Job-based framing guidance - how to position achievements for this role (e.g., "emphasize scalability and performance", "highlight team leadership", "focus on customer impact")',
    ),
  content_limits: contentLimitsSchema
    .optional()
    .describe(
      'Quantity constraints to keep CV concise (1-2 pages). CRITICAL for preventing bloated CVs.',
    ),
  section_guidance: z
    .object({
      required_sections: z
        .array(z.string())
        .optional()
        .describe(
          'Sections critical for this job type (e.g., "education" for technical roles, "certifications" for licensed professions). Content tailor will include these if profile data exists.',
        ),
      should_emphasize: z
        .array(z.string())
        .optional()
        .describe(
          'Sections that should be prominent for this role (e.g., "experience", "projects", "skills"). Content tailor will prioritize these if available.',
        ),
      should_include_if_available: z
        .array(z.string())
        .optional()
        .describe(
          'Sections that would strengthen candidacy for this role (e.g., "certifications", "publications", "awards"). Content tailor will include if profile has them.',
        ),
      can_minimize: z
        .array(z.string())
        .optional()
        .describe(
          'Sections less relevant for this role (e.g., "volunteer_experience" for highly technical role). Content tailor may omit or condense these.',
        ),
    })
    .describe(
      'Job-based section importance guidance. Content tailor interprets these against actual profile data.',
    ),
});

/**
 * Schema for job analysis data payload
 */
const jobAnalysisDataSchema = z.object({
  job_title: z.string().describe('The job title from the posting'),
  company: z.string().optional().describe('Company name if available'),
  skills: z
    .array(skillItemSchema)
    .describe('Extracted skills and qualifications'),
  technologies: z
    .array(z.string())
    .describe(
      'Specific technologies, tools, platforms, or languages mentioned',
    ),
  experience_level: z
    .object({
      years: z.string().optional().describe('Required years of experience'),
      seniority: z
        .string()
        .optional()
        .describe('Seniority level (e.g., "Senior", "Mid-level", "Lead")'),
    })
    .optional()
    .describe('Expected experience level'),
  keywords: z
    .array(keywordSchema)
    .describe('ATS keywords with variations and priority'),
  tailoring_strategy: tailoringStrategySchema.describe(
    'Strategic recommendations for CV tailoring',
  ),
  key_responsibilities: z
    .array(z.string())
    .optional()
    .describe('Main responsibilities mentioned in the job posting'),
  additional_notes: z
    .string()
    .optional()
    .describe('Any additional insights or recommendations'),
});

/**
 * Tool for sending job analysis downstream for content optimization
 *
 * Flow:
 * 1. Analyze the job description
 * 2. Call this tool with structured analysis
 * 3. Tool creates a message and stores it in state.specialist_messages
 * 4. Downstream specialist receives the message automatically injected in its system prompt
 * 5. Content optimization uses the analysis to tailor CV content
 */
export const sendJobAnalysisTool = createSendMessageTool(
  'send_job_analysis',
  'job_analyst',
  'content_tailor',
  'job_analysis',
  jobAnalysisDataSchema,
  'Send structured job analysis for downstream CV content optimization. ' +
    'Include all extracted requirements, keywords, and tailoring recommendations. ' +
    'Present the analysis to the user BEFORE calling this tool.',
);
