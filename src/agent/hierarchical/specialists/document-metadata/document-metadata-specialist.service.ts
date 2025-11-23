import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { AIMessage } from '@langchain/core/messages';

import { buildPrompt } from '../../prompts';
import { ExtractedMetadataSchema } from './schemas/metadata-extraction.schema';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { AgentState } from '../../../types/agent-state';

const DOCUMENT_METADATA_SPECIALIST_SYSTEM_PROMPT = buildPrompt('document_metadata_specialist');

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
