import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { AIMessage } from '@langchain/core/messages';

import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { DOCUMENT_METADATA_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { DOCUMENT_METADATA_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/document-metadata.constant';
import { ExtractedMetadataSchema } from './schemas/metadata-extraction.schema';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { AgentState } from '../../../types/agent-state';

// Generate schema description for the prompt
const generateSchemaDescription = (): string => {
  return `
**Output Format:**
Return your response as a JSON code block wrapped in \`\`\`json\`\`\` tags.

**Schema Structure (Flexible):**
\`\`\`json
{
  "sourceType": "resume | cv | pdf_text | user_input | job_description",
  "experience": [
    {
      "company": "string",
      "position": "string",
      "location": { "city": "string", "state": "string", "country": "string", "remote": boolean },
      "dates": { "startDate": "YYYY-MM", "endDate": "YYYY-MM or Present", "duration": "string" },
      "skills": [{ "name": "string", "category": "string", "proficiency": "string" }],
      "technologies": [{ "name": "string", "category": "string" }],
      "highlights": [{ "description": "string", "impact": "string", "metrics": [...] }],
      "responsibilities": ["string"],
      "industry": "string",
      "companySize": "string",
      "employmentType": "string"
      // Add any other relevant fields you identify
    }
  ],
  "education": [...],
  "projects": [...],
  "certifications": [...],
  "awards": [...],
  "publications": [...],
  "volunteer": [...],
  "globalSkills": [...],
  "globalTechnologies": [...],
  "summary": "string",
  "extractionNotes": "string"
  // Add any other top-level fields you identify
}
\`\`\`

**Important:** The schema is flexible - you can add additional key-value pairs you identify as relevant.
`;
};

const DOCUMENT_METADATA_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: DOCUMENT_METADATA_SPECIALIST_ROLE,
  mission:
    'Extract structured metadata from text sources (resumes, CVs, PDF text, user input) organized by section and item to maintain context and relationships',
  capabilities: DOCUMENT_METADATA_SPECIALIST_CAPABILITIES,
  toolGuidance: `${generateSchemaDescription()}

**Source Types:**
- **Resume/CV**: Structured career documents
- **PDF Text**: Extracted text from PDF files
- **User Input**: Free-form text provided by users
- **Job Description**: Job posting text (for analysis and targeting)

**Organization Principle:**
Metadata is organized BY ITEM/SECTION to maintain context:
- Each experience item has its own skills, technologies, highlights
- Each education item has its own skills, technologies, highlights
- Each project has its own technologies, skills, highlights
- This prevents mixing metadata from different contexts

**Extraction Guidelines:**
- **Organize by Item**: Keep metadata grouped with its source item
- **Be Comprehensive**: Extract ALL relevant information
- **Be Precise**: Use exact names, values, and terms from the text
- **No Hallucination**: Only extract information actually present
- **Preserve Context**: Maintain relationships between items and their metadata
- **Quantify When Possible**: Extract specific numbers, percentages, amounts
- **Normalize Formats**: Use consistent date formats (YYYY-MM)
- **Be Flexible**: Add any additional fields you identify as relevant`,
  additionalGuidance: `**Quality Standards:**
- **Context Preservation**: Keep metadata organized by item/section
- **Completeness**: Don't miss important information
- **Accuracy**: Extract exactly what's written, no interpretation
- **Consistency**: Use standard formats and categories
- **Clarity**: Make extracted data easy to understand and use
- **Flexibility**: Identify and include any relevant metadata not in the base schema

**Example Organization:**
If a resume mentions "Python" in two different jobs:
- Job 1 (2020-2022): Include Python in THIS job's technologies
- Job 2 (2018-2020): Include Python in THIS job's technologies
- Do NOT create a single flat list of technologies

**Remember:**
- Organize metadata BY ITEM to maintain context
- Extract ALL relevant information comprehensively
- Be precise and accurate - no hallucination
- Output as JSON in code block: \`\`\`json { ... } \`\`\`
- Focus on factual, structured data

# YOUR WORKFLOW

1. **Extract Data**: Analyze the text and extract structured metadata.
2. **Output JSON**: Return the extracted data as a JSON code block.
3. **Route to End**: Call \`route_to(__end__)\` immediately after outputting the JSON.

**DO NOT update todos.** The coordinator will handle that.
**DO NOT output conversational text.** Just the JSON and the routing tool call.`,
});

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
   * This specialist extracts metadata and returns it as JSON
   */
  createGraph(
    _authUserId: string,
    _sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality',
    provider?: string,
    parentCoordinator: string = 'profiling_coordinator',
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
    const typedLlm = llm as { bindTools: (tools: unknown[]) => unknown };

    // No tools for this specialist (it just returns JSON)
    const tools: unknown[] = [];

    // Create tool node using shared utility
    const toolNode = async (state: AgentState) => {
      // This specialist doesn't use tools, but we need the node for the graph structure
      // The route_to tool will be added by buildSpecialistGraph
      return { messages: [] };
    };

    // Custom post-processing to extract and validate metadata from response
    const extractMetadata = (response: AIMessage): AIMessage => {
      // Try to parse JSON from response (flexible parsing)
      let extractedMetadata = null;
      let contentToParse = '';

      // Handle both string and array content
      if (typeof response.content === 'string') {
        contentToParse = response.content;
      } else if (Array.isArray(response.content)) {
        // If content is an array, concatenate all text parts
        contentToParse = response.content
          .map((part) => {
            if (typeof part === 'string') return part;
            if (part && typeof part === 'object' && 'text' in part)
              return (part as { text: string }).text;
            return '';
          })
          .join('\n');
      }

      if (contentToParse) {
        // Skip any <tool_code> sections - we only want the JSON
        const toolCodeMatch = contentToParse.match(
          /<tool_code>\s*([\s\S]*?)\s*<\/tool_code>/,
        );
        if (toolCodeMatch) {
          this.logger.debug(
            'Found <tool_code> section, will skip it and look for JSON elsewhere',
          );
          // Remove tool_code section from content
          contentToParse = contentToParse.replace(
            /<tool_code>\s*[\s\S]*?\s*<\/tool_code>/g,
            '',
          );
        }

        // Extract JSON from code block if present
        const jsonMatch = contentToParse.match(/```json\s*([\s\S]*?)\s*```/);
        if (jsonMatch) {
          try {
            extractedMetadata = JSON.parse(jsonMatch[1]);
          } catch (parseError) {
            this.logger.warn(
              `Failed to parse JSON from code block: ${getErrorMessage(parseError)}`,
            );
          }
        }

        // If no code block, try parsing the whole content
        if (!extractedMetadata) {
          try {
            extractedMetadata = JSON.parse(contentToParse.trim());
          } catch (parseError) {
            this.logger.warn(
              `Failed to parse JSON from content: ${getErrorMessage(parseError)}`,
            );
          }
        }
      }

      // Validate against schema (flexible - won't fail on extra fields)
      if (extractedMetadata) {
        try {
          const validated = ExtractedMetadataSchema.parse(extractedMetadata);
          this.logger.debug('Metadata validated successfully');

          // Add validated metadata to response
          return new AIMessage({
            content: response.content,
            additional_kwargs: {
              ...response.additional_kwargs,
              extracted_metadata: validated,
            },
          });
        } catch (validationError) {
          this.logger.warn(
            `Metadata validation failed (continuing anyway): ${getErrorMessage(validationError)}`,
          );
          // Continue with unvalidated metadata
          return new AIMessage({
            content: response.content,
            additional_kwargs: {
              ...response.additional_kwargs,
              extracted_metadata: extractedMetadata,
            },
          });
        }
      }

      // If no metadata extracted, return response as-is
      this.logger.warn('No metadata extracted from response');
      return response;
    };

    // Build the StateGraph using the shared builder
    // Note: buildSpecialistGraph doesn't support postProcessResponse yet,
    // so we'll need to handle metadata extraction differently
    // For now, we'll use the standard pattern and handle metadata in the coordinator
    return buildSpecialistGraph({
      specialistName: 'Document Metadata Specialist',
      systemPrompt: DOCUMENT_METADATA_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator,
    });
  }
}
