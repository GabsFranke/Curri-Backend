import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph, interrupt } from '@langchain/langgraph';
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
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import {
  parseRoutingFromResponse,
  stripRoutingTags,
} from '../../../utils/routing-parser.util';

import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { DOCUMENT_METADATA_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { DOCUMENT_METADATA_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/document-metadata.constant';
import { ExtractedMetadataSchema } from './schemas/metadata-extraction.schema';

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
- Focus on factual, structured data`,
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
    const typedLlm = llm;

    // Build the StateGraph
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('wait_for_user', (_state: AgentState) => {
        // This node calls interrupt() to pause and wait for user input
        this.logger.debug(
          'wait_for_user node (Document Metadata Specialist) - calling interrupt()',
        );
        const userInput = interrupt('waiting_for_user_input');

        this.logger.debug(`User input received after interrupt: ${userInput}`);

        // When resumed, add the user's message to state as HumanMessage
        // Clear routing state to force fresh routing decision
        return {
          messages: [new HumanMessage(userInput)],
          routing: {
            next_node: undefined,
            reasoning: undefined,
          },
        };
      })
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
          const messages = await buildAgentMessages(
            DOCUMENT_METADATA_SPECIALIST_SYSTEM_PROMPT,
            state,
            'document_metadata_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] Document Metadata Specialist:\n${systemPromptContent}`,
          );

          this.logger.debug(`Invoking LLM - ${messages.length} messages`);

          // Regular LLM invocation - agent will return JSON in code block
          const response = await invokeWithRetry(
            typedLlm as unknown as Runnable,
            messages,
            this.logger,
          );

          // Parse routing decision from response
          const responseContent =
            typeof response.content === 'string'
              ? response.content
              : JSON.stringify(response.content);

          const routingDecision = parseRoutingFromResponse(responseContent);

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
                  return part.text;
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
            const jsonMatch = contentToParse.match(
              /```json\s*([\s\S]*?)\s*```/,
            );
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
                  `Failed to parse JSON from code block: ${getErrorMessage(parseError)}`,
                );
              }
            }
          }

          // Validate against schema (flexible - won't fail on extra fields)
          if (extractedMetadata) {
            try {
              const validated =
                ExtractedMetadataSchema.parse(extractedMetadata);
              this.logger.debug('Metadata validated successfully');

              // Strip routing tags from user-facing message
              const cleanContent = stripRoutingTags(
                typeof response.content === 'string'
                  ? response.content
                  : JSON.stringify(response.content),
              );

              // Add validated metadata to response
              const aiMessage = new AIMessage({
                content: cleanContent,
                additional_kwargs: {
                  ...response.additional_kwargs,
                  extracted_metadata: validated,
                },
              });

              // Return specialist response with routing state
              // Clear active_specialist when not waiting (END or other routing)
              const routingState = routingDecision
                ? {
                    next_node: routingDecision.next,
                    reasoning: routingDecision.reasoning,
                    active_agent:
                      routingDecision.next === 'wait_for_user'
                        ? parentCoordinator
                        : undefined,
                    active_specialist:
                      routingDecision.next === 'wait_for_user'
                        ? 'document_metadata_specialist'
                        : undefined, // Clear when not waiting
                  }
                : undefined;

              return {
                messages: [aiMessage],
                routing: routingState,
              };
            } catch (validationError) {
              this.logger.warn(
                `Metadata validation failed (continuing anyway): ${getErrorMessage(validationError)}`,
              );
              // Continue with unvalidated metadata
              // Strip routing tags from user-facing message
              const cleanContent = stripRoutingTags(
                typeof response.content === 'string'
                  ? response.content
                  : JSON.stringify(response.content),
              );

              const aiMessage = new AIMessage({
                content: cleanContent,
                additional_kwargs: {
                  ...response.additional_kwargs,
                  extracted_metadata: extractedMetadata,
                },
              });

              // Return specialist response with routing state
              // Clear active_specialist when not waiting (END or other routing)
              const routingState = routingDecision
                ? {
                    next_node: routingDecision.next,
                    reasoning: routingDecision.reasoning,
                    active_agent:
                      routingDecision.next === 'wait_for_user'
                        ? parentCoordinator
                        : undefined,
                    active_specialist:
                      routingDecision.next === 'wait_for_user'
                        ? 'document_metadata_specialist'
                        : undefined, // Clear when not waiting
                  }
                : undefined;

              return {
                messages: [aiMessage],
                routing: routingState,
              };
            }
          }

          // If no metadata extracted, return response as-is
          this.logger.warn('No metadata extracted from response');

          // Strip routing tags from user-facing message
          const cleanContent = stripRoutingTags(
            typeof response.content === 'string'
              ? response.content
              : JSON.stringify(response.content),
          );

          const cleanMessage = new AIMessage({
            content: cleanContent,
            id: response.id,
          });

          // Return specialist response with routing state
          // Clear active_specialist when not waiting (END or other routing)
          const routingState = routingDecision
            ? {
                next_node: routingDecision.next,
                reasoning: routingDecision.reasoning,
                active_agent:
                  routingDecision.next === 'wait_for_user'
                    ? parentCoordinator
                    : undefined,
                active_specialist:
                  routingDecision.next === 'wait_for_user'
                    ? 'document_metadata_specialist'
                    : undefined, // Clear when not waiting
              }
            : undefined;

          return {
            messages: [cleanMessage],
            routing: routingState,
          };
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            `Error in Document Metadata Specialist agent node: ${errorMessage}`,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          // Check for routing decision
          const nextNode = state.routing?.next_node;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            this.logger.debug(`Routing to: ${String(target)}`);
            return target as string;
          }

          // Default to END if no routing decision
          this.logger.debug('No routing decision - defaulting to END');
          return END;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('wait_for_user', 'agent');

    // Compile without checkpointer (specialists don't need persistence)
    const compiledGraph = workflow.compile();

    this.logger.debug(
      'Document Metadata Specialist graph compiled successfully',
    );

    return compiledGraph;
  }
}
