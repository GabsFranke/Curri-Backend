import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';

@Injectable()
export class TokenUsageExtractorService {
  constructor(private readonly logger: LoggerService) {}

  /**
   * Extracts token usage from a stream chunk.
   * Supports hierarchical agents (supervisor, coordinators, specialists).
   * @param nodeOutput The output from the graph node.
   * @param fallbackModelName A fallback model name if not found in metadata.
   * @returns TokenUsage object or null if no usage data is found.
   */
  extractTokenUsageFromChunk(
    nodeOutput: Record<string, unknown>,
    fallbackModelName?: string,
  ): TokenUsage | null {
    const nodeOutputWithMessages = nodeOutput as {
      messages?: Array<{
        response_metadata?: {
          tokenUsage?: {
            promptTokens: number;
            completionTokens: number;
          };
          model_name?: string;
        };
        usage_metadata?: {
          input_tokens: number;
          output_tokens: number;
        };
        additional_kwargs?: {
          usage?: {
            prompt_tokens: number;
            completion_tokens: number;
          };
        };
      }>;
    };

    if (
      !nodeOutputWithMessages.messages ||
      !nodeOutputWithMessages.messages.length
    ) {
      return null;
    }

    const lastMessage =
      nodeOutputWithMessages.messages[
        nodeOutputWithMessages.messages.length - 1
      ];
    let modelName = fallbackModelName || 'unknown';
    let promptTokens = 0;
    let completionTokens = 0;

    // Try response_metadata.tokenUsage (OpenAI format)
    if (lastMessage.response_metadata?.tokenUsage) {
      const usage = lastMessage.response_metadata.tokenUsage;
      promptTokens = usage.promptTokens || 0;
      completionTokens = usage.completionTokens || 0;

      // Try multiple places for model name in response_metadata
      const responseMetadata = lastMessage.response_metadata as Record<
        string,
        unknown
      >;
      modelName =
        (responseMetadata.model_name as string) ||
        (responseMetadata.model as string) ||
        (responseMetadata.modelName as string) ||
        fallbackModelName ||
        'unknown';

      this.logger.debug(
        `Extracted token usage (response_metadata): prompt=${promptTokens}, completion=${completionTokens}, model=${modelName}`,
      );
    }
    // Try usage_metadata (Anthropic format)
    else if (lastMessage.usage_metadata) {
      const usage = lastMessage.usage_metadata;
      promptTokens = usage.input_tokens || 0;
      completionTokens = usage.output_tokens || 0;

      // For Anthropic/Bedrock, model name is usually not in usage_metadata
      // Use fallback which should come from the controller
      modelName = fallbackModelName || 'unknown';

      this.logger.debug(
        `Extracted token usage (usage_metadata): input=${promptTokens}, output=${completionTokens}, model=${modelName}`,
      );
    }
    // Try additional_kwargs.usage (alternative format)
    else if (lastMessage.additional_kwargs?.usage) {
      const usage = lastMessage.additional_kwargs.usage;
      promptTokens = usage.prompt_tokens || 0;
      completionTokens = usage.completion_tokens || 0;

      // Try to get model from additional_kwargs
      const additionalKwargs = lastMessage.additional_kwargs as Record<
        string,
        unknown
      >;
      modelName =
        (additionalKwargs.model as string) || fallbackModelName || 'unknown';

      this.logger.debug(
        `Extracted token usage (additional_kwargs): prompt=${promptTokens}, completion=${completionTokens}, model=${modelName}`,
      );
    } else {
      return null;
    }

    if (promptTokens === 0 && completionTokens === 0) {
      return null;
    }

    return {
      model: modelName,
      promptTokens,
      completionTokens,
    };
  }
}
