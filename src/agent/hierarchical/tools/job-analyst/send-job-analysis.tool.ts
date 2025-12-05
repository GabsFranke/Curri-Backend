import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

/**
 * Schema for a single skill or qualification
 */
const skillItemSchema = z.object({
  name: z.string().describe('Skill or qualification name'),
  importance: z
    .enum(['required', 'preferred', 'implicit'])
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
 * Schema for tailoring recommendations
 */
const tailoringStrategySchema = z.object({
  emphasis_areas: z
    .array(z.string())
    .describe(
      'Profile sections to highlight (e.g., "technical skills", "leadership experience")',
    ),
  content_angles: z
    .array(z.string())
    .describe(
      'How to frame experience and achievements (e.g., "emphasize scalability", "highlight team collaboration")',
    ),
  section_recommendations: z
    .object({
      include: z
        .array(z.string())
        .optional()
        .describe('Sections that should definitely be included'),
      emphasize: z
        .array(z.string())
        .optional()
        .describe('Sections to give more prominence'),
      de_emphasize: z
        .array(z.string())
        .optional()
        .describe('Sections to minimize or omit'),
    })
    .describe('Recommendations for which sections to include/emphasize'),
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
    .describe('Specific technologies, tools, platforms, or languages mentioned'),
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
