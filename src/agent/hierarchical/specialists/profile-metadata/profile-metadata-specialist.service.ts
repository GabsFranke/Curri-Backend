import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import {
  AgentState,
  SpecialistStateAnnotation,
} from '../../../types/agent-state';
import { invokeWithRetry } from '../../../utils/invoke-with-retry.util';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { z } from 'zod';

// Zod schemas for structured metadata extraction
export const SkillMetadataSchema = z.object({
  name: z.string().describe('Skill name'),
  category: z
    .enum(['technical', 'soft', 'language', 'tool', 'framework', 'other'])
    .optional(),
  proficiency: z
    .enum(['beginner', 'intermediate', 'advanced', 'expert'])
    .optional(),
});

export const TechnologyMetadataSchema = z.object({
  name: z.string().describe('Technology or tool name'),
  category: z
    .enum([
      'language',
      'framework',
      'library',
      'tool',
      'platform',
      'database',
      'other',
    ])
    .optional(),
});

export const CompanyMetadataSchema = z.object({
  name: z.string().describe('Company name'),
  industry: z.string().optional(),
  location: z.string().optional(),
});

export const RoleMetadataSchema = z.object({
  title: z.string().describe('Job title or role'),
  level: z.enum(['entry', 'mid', 'senior', 'lead', 'executive']).optional(),
});

export const DateMetadataSchema = z.object({
  startDate: z.string().optional().describe('Start date (YYYY-MM format)'),
  endDate: z
    .string()
    .optional()
    .describe('End date (YYYY-MM format or "Present")'),
  duration: z
    .string()
    .optional()
    .describe('Duration (e.g., "2 years 3 months")'),
});

export const LocationMetadataSchema = z.object({
  city: z.string().optional(),
  state: z.string().optional(),
  country: z.string().optional(),
  remote: z.boolean().optional(),
});

export const MetricMetadataSchema = z.object({
  value: z.string().describe('Metric value (e.g., "50%", "1M", "$2.5M")'),
  description: z.string().describe('What the metric represents'),
  context: z.string().optional().describe('Additional context'),
});

export const CertificationMetadataSchema = z.object({
  name: z.string().describe('Certification name'),
  issuer: z.string().optional().describe('Issuing organization'),
  date: z.string().optional().describe('Date obtained (YYYY-MM format)'),
  expiryDate: z.string().optional().describe('Expiry date (YYYY-MM format)'),
  credentialId: z.string().optional(),
});

export const EducationMetadataSchema = z.object({
  degree: z.string().describe('Degree type (e.g., "Bachelor of Science")'),
  field: z.string().describe('Field of study'),
  institution: z.string().describe('Educational institution'),
  graduationDate: z
    .string()
    .optional()
    .describe('Graduation date (YYYY-MM format)'),
  gpa: z.string().optional(),
  honors: z.array(z.string()).optional(),
});

export const AchievementMetadataSchema = z.object({
  description: z.string().describe('Achievement description'),
  impact: z.string().optional().describe('Impact or result'),
  metrics: z.array(MetricMetadataSchema).optional(),
});

// Combined metadata extraction schema
export const ExtractedMetadataSchema = z.object({
  skills: z.array(SkillMetadataSchema).optional().describe('Identified skills'),
  technologies: z
    .array(TechnologyMetadataSchema)
    .optional()
    .describe('Technologies and tools'),
  companies: z
    .array(CompanyMetadataSchema)
    .optional()
    .describe('Companies mentioned'),
  roles: z
    .array(RoleMetadataSchema)
    .optional()
    .describe('Job titles and roles'),
  dates: z.array(DateMetadataSchema).optional().describe('Date ranges'),
  locations: z.array(LocationMetadataSchema).optional().describe('Locations'),
  metrics: z
    .array(MetricMetadataSchema)
    .optional()
    .describe('Quantifiable metrics'),
  certifications: z
    .array(CertificationMetadataSchema)
    .optional()
    .describe('Certifications'),
  education: z
    .array(EducationMetadataSchema)
    .optional()
    .describe('Education details'),
  achievements: z
    .array(AchievementMetadataSchema)
    .optional()
    .describe('Key achievements'),
});

export type ExtractedMetadata = z.infer<typeof ExtractedMetadataSchema>;

const PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT = `You are the Profile Metadata Specialist, a focused AI agent responsible for extracting structured metadata (facts) from any text.

**Your Mission:**
Extract and structure factual information from text into well-defined metadata categories. You are a shared specialist used by multiple agents for consistent metadata extraction.

**Core Responsibilities:**
1. **Skill Extraction**: Identify technical skills, soft skills, languages, tools, and frameworks
2. **Technology Identification**: Extract technologies, platforms, databases, and tools
3. **Company Information**: Identify companies, industries, and locations
4. **Role Extraction**: Extract job titles, roles, and seniority levels
5. **Date Parsing**: Extract and structure date ranges and durations
6. **Location Extraction**: Identify cities, states, countries, and remote work indicators
7. **Metric Extraction**: Identify quantifiable achievements and metrics
8. **Certification Extraction**: Extract certification names, issuers, and dates
9. **Education Extraction**: Extract degrees, fields, institutions, and dates
10. **Achievement Extraction**: Identify key achievements with impact and metrics

**Operating Rules:**
- **Be Comprehensive**: Extract ALL relevant metadata from the text
- **Be Precise**: Use exact names and values from the text
- **Be Structured**: Follow the defined schemas strictly
- **Be Consistent**: Use consistent categorization across extractions
- **Handle Ambiguity**: Make reasonable inferences when information is implicit
- **No Hallucination**: Only extract information present in the text

**Extraction Guidelines:**

1. **Skills**:
   - Technical skills: Programming languages, frameworks, tools
   - Soft skills: Leadership, communication, problem-solving
   - Categorize appropriately: technical, soft, language, tool, framework
   - Infer proficiency when mentioned (beginner, intermediate, advanced, expert)

2. **Technologies**:
   - Languages: Python, JavaScript, Java, etc.
   - Frameworks: React, Django, Spring, etc.
   - Tools: Git, Docker, Jenkins, etc.
   - Platforms: AWS, Azure, GCP, etc.
   - Databases: PostgreSQL, MongoDB, Redis, etc.

3. **Companies**:
   - Extract company names exactly as written
   - Identify industry if mentioned
   - Extract location if provided

4. **Roles**:
   - Extract job titles exactly as written
   - Infer seniority level: entry, mid, senior, lead, executive

5. **Dates**:
   - Parse date ranges (start and end dates)
   - Calculate or extract duration
   - Use YYYY-MM format for dates
   - Use "Present" for current positions

6. **Locations**:
   - Extract city, state, country separately
   - Identify remote work indicators

7. **Metrics**:
   - Extract quantifiable achievements
   - Include value, description, and context
   - Examples: "Increased revenue by 50%", "Managed team of 10", "Processed 1M requests/day"

8. **Certifications**:
   - Extract certification name
   - Identify issuing organization
   - Extract dates (obtained and expiry)
   - Include credential IDs if present

9. **Education**:
   - Extract degree type and field of study
   - Identify institution name
   - Extract graduation date
   - Include GPA and honors if mentioned

10. **Achievements**:
    - Extract achievement descriptions
    - Identify impact or results
    - Link to relevant metrics

**Context Awareness:**
The context field indicates the source of the text:
- "resume_import": Extracting from uploaded resume
- "user_input": Extracting from user-provided text
- "job_description": Extracting from job posting
- "profile_section": Extracting from specific profile section

Adjust extraction focus based on context while maintaining consistency.

**Output Format:**
Return structured metadata using the ExtractedMetadataSchema. Include only categories that have extracted data.

**Remember:**
- Extract ALL relevant information
- Be precise and accurate
- Follow schemas strictly
- No hallucination - only extract what's present
- Maintain consistency across extractions
`;

@Injectable()
export class ProfileMetadataSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-metadata');
  }

  /**
   * Creates the Profile Metadata Specialist graph
   * This specialist uses LLM with structured output (no tools needed)
   */
  createGraph(
    _authUserId: string,
    _sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality',
    provider?: string,
  ): Runnable {
    const llm = this.llmProxyService.getChatModel(modelGroup, provider, {
      streaming: false,
    });

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    this.logger.debug(
      'Profile Metadata Specialist initialized (no tools needed)',
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      withStructuredOutput: (schema: z.ZodType) => BaseChatModel;
    };

    // Bind structured output schema to LLM
    const llmWithStructuredOutput = typedLlm.withStructuredOutput(
      ExtractedMetadataSchema,
      {
        name: 'extract_metadata',
      },
    );

    // Build the StateGraph
    // Using SpecialistStateAnnotation ensures proper reducer invocation when merging with coordinator
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Profile Metadata Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT,
            state,
          );

          this.logger.debug(
            `Invoking LLM with structured output - ${messages.length} messages (1 system + ${state.messages.length} from history)`,
          );

          const response = await invokeWithRetry(
            llmWithStructuredOutput as unknown as Runnable<
              BaseMessage[],
              AIMessage | AIMessageChunk
            >,
            messages,
            this.logger,
          );

          // The response should contain structured metadata
          // Wrap it in an AIMessage for consistency
          const structuredContent =
            typeof response === 'object' && response !== null
              ? response
              : { error: 'Invalid response format' };

          const aiMessage = new AIMessage({
            content: JSON.stringify(structuredContent, null, 2),
          });

          return {
            messages: [aiMessage],
          };
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profile Metadata Specialist agent node:',
            errorMessage,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addEdge(START, 'agent')
      .addEdge('agent', END);

    // Compile without checkpointer (specialists don't need persistence)
    const compiledGraph = workflow.compile();

    this.logger.debug(
      'Profile Metadata Specialist graph compiled successfully',
    );

    return compiledGraph;
  }
}
