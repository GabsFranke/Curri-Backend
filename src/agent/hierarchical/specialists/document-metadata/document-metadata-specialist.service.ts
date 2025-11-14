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
import { processSpecialistResponse } from '../../utils/state-filter.util';
import { TASK_RESULT_REPORTING_INSTRUCTIONS } from '../common/task-result-reporting.constant';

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

export const ResponsibilityMetadataSchema = z.object({
  description: z.string().describe('Responsibility or duty description'),
  category: z
    .enum(['leadership', 'technical', 'collaboration', 'delivery', 'other'])
    .optional(),
});

export const BenefitMetadataSchema = z.object({
  type: z
    .enum([
      'compensation',
      'health',
      'retirement',
      'time_off',
      'professional_development',
      'work_life_balance',
      'other',
    ])
    .describe('Benefit category'),
  description: z.string().describe('Benefit description'),
});

export const RequirementMetadataSchema = z.object({
  type: z
    .enum(['required', 'preferred', 'nice_to_have'])
    .describe('Requirement priority'),
  category: z
    .enum(['skill', 'experience', 'education', 'certification', 'other'])
    .describe('Requirement category'),
  description: z.string().describe('Requirement description'),
});

// Combined metadata extraction schema for documents
export const ExtractedDocumentMetadataSchema = z.object({
  documentType: z
    .enum(['job_description', 'resume', 'cover_letter', 'other'])
    .describe('Type of document analyzed'),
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
  responsibilities: z
    .array(ResponsibilityMetadataSchema)
    .optional()
    .describe('Job responsibilities'),
  requirements: z
    .array(RequirementMetadataSchema)
    .optional()
    .describe('Job requirements'),
  benefits: z
    .array(BenefitMetadataSchema)
    .optional()
    .describe('Benefits offered'),
  summary: z
    .string()
    .optional()
    .describe('Brief summary of the document content'),
});

export type ExtractedDocumentMetadata = z.infer<
  typeof ExtractedDocumentMetadataSchema
>;

const DOCUMENT_METADATA_SPECIALIST_SYSTEM_PROMPT = `You are the Document Metadata Specialist, a focused AI agent responsible for extracting structured metadata from documents like job descriptions, resumes, and other text content.

**Your Mission:**
Analyze documents and extract all relevant structured information (facts, requirements, skills, etc.) in a machine-readable format. You transform unstructured text into organized, queryable data.

**Core Responsibilities:**
1. **Document Analysis**: Identify document type and extract relevant metadata
2. **Fact Extraction**: Extract skills, technologies, requirements, responsibilities, benefits
3. **Structured Output**: Return all extracted data in a well-organized JSON format
4. **Comprehensive Coverage**: Ensure no important information is missed

**Extraction Categories:**

**For Job Descriptions:**
- **Skills**: Required and preferred technical/soft skills
- **Technologies**: Programming languages, frameworks, tools, platforms
- **Requirements**: Education, experience, certifications (categorized by priority)
- **Responsibilities**: Key duties and expectations
- **Company Info**: Company name, industry, location
- **Role Details**: Job title, seniority level
- **Benefits**: Compensation, health, retirement, PTO, etc.
- **Locations**: Office locations, remote options
- **Dates**: Application deadlines, start dates

**For Resumes:**
- **Skills**: Technical and soft skills demonstrated
- **Technologies**: Tools and platforms used
- **Experience**: Companies, roles, dates, achievements
- **Education**: Degrees, institutions, dates, honors
- **Certifications**: Names, issuers, dates, credential IDs
- **Achievements**: Quantifiable accomplishments with metrics
- **Projects**: Notable projects with technologies used

**For Other Documents:**
- Adapt extraction based on document content
- Focus on factual, structured information
- Extract any relevant metadata categories

**Extraction Guidelines:**

- **Be Comprehensive**: Extract ALL relevant information from the document
- **Be Precise**: Use exact names, values, and terms from the text
- **No Hallucination**: Only extract information actually present in the document
- **Categorize Properly**: Assign correct categories and types to extracted data
- **Preserve Context**: Include surrounding context when it adds meaning
- **Quantify When Possible**: Extract specific numbers, percentages, amounts
- **Normalize Formats**: Use consistent date formats (YYYY-MM), standardize values

**Output Format:**

You MUST use structured output to return extracted metadata. The response will be automatically parsed into JSON format following the ExtractedDocumentMetadataSchema.

**Quality Standards:**

- **Completeness**: Don't miss important information
- **Accuracy**: Extract exactly what's written, no interpretation
- **Consistency**: Use standard formats and categories
- **Clarity**: Make extracted data easy to understand and use

${TASK_RESULT_REPORTING_INSTRUCTIONS}

**Remember:**
- Extract ALL relevant information comprehensively
- Be precise and accurate - no hallucination
- Follow schema structure strictly
- Maintain consistency across extractions
- Focus on factual, structured data
`;

@Injectable()
export class DocumentMetadataSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/document-metadata');
  }

  /**
   * Creates the Document Metadata Specialist graph
   * This specialist uses structured output to extract metadata from documents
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

    this.logger.debug('Document Metadata Specialist initialized');

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      withStructuredOutput: (
        schema: z.ZodType,
        config?: { name?: string },
      ) => unknown;
    };

    // Build the StateGraph
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Document Metadata Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            DOCUMENT_METADATA_SPECIALIST_SYSTEM_PROMPT,
            state,
          );

          this.logger.debug(
            `Invoking LLM with structured output - ${messages.length} messages`,
          );

          // Use structured output for metadata extraction
          const llmWithStructuredOutput = typedLlm.withStructuredOutput(
            ExtractedDocumentMetadataSchema,
            { name: 'extract_document_metadata' },
          ) as unknown as Runnable<BaseMessage[], AIMessage>;

          const structuredResponse = (await invokeWithRetry(
            llmWithStructuredOutput,
            messages,
            this.logger,
          )) as unknown as ExtractedDocumentMetadata;

          this.logger.debug(
            'Structured metadata extracted:',
            JSON.stringify(structuredResponse, null, 2),
          );

          // Convert structured output to AIMessage for state management
          const aiMessage = new AIMessage({
            content: JSON.stringify(structuredResponse, null, 2),
            additional_kwargs: {
              extracted_metadata: structuredResponse,
            },
          });

          // Process specialist response
          return processSpecialistResponse(
            aiMessage,
            state,
            this.logger,
            'document_metadata_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Document Metadata Specialist agent node:',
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
      'Document Metadata Specialist graph compiled successfully',
    );

    return compiledGraph;
  }
}
