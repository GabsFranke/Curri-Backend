import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';

/** Usage as Bedrock Converse reports it */
interface BedrockUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
}

@Injectable()
export class TokenUsageExtractorService {
  constructor(private readonly logger: LoggerService) {}

  /**
   * Extracts token usage from a stream chunk.
   * Supports Curri and the Curris it starts.
   *
   * Cache tokens come only from Bedrock's raw usage
   * (`response_metadata.metadata.usage` when streamed,
   * `response_metadata.usage` otherwise), whose inputTokens already leaves
   * them out. Every other shape bills its whole prompt count as promptTokens:
   * LangChain's `usage_metadata.input_token_details` is not read, because
   * streamed Gemini calls repeat cache_read on every chunk and the merged
   * message sums it, and the other providers have no cache prices, so their
   * cache reads bill at the prompt rate anyway.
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
          // Raw Bedrock Converse usage: under metadata when streamed
          usage?: BedrockUsage;
          metadata?: { usage?: BedrockUsage };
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
    let modelName: string;
    let promptTokens: number;
    let completionTokens: number;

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

      // A Bedrock reply names no model, except one the quota fallback model
      // stamped. Otherwise the name comes from the caller.
      modelName =
        lastMessage.response_metadata?.model_name ||
        fallbackModelName ||
        'unknown';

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

    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    const bedrockUsage =
      lastMessage.response_metadata?.metadata?.usage ??
      lastMessage.response_metadata?.usage;
    if (
      typeof bedrockUsage?.cacheReadInputTokens === 'number' ||
      typeof bedrockUsage?.cacheWriteInputTokens === 'number'
    ) {
      // Bedrock's own inputTokens already leaves the cached tokens out
      cacheReadTokens = bedrockUsage.cacheReadInputTokens ?? 0;
      cacheWriteTokens = bedrockUsage.cacheWriteInputTokens ?? 0;
      if (typeof bedrockUsage.inputTokens === 'number') {
        promptTokens = bedrockUsage.inputTokens;
      }
    }

    if (
      promptTokens === 0 &&
      completionTokens === 0 &&
      cacheReadTokens === 0 &&
      cacheWriteTokens === 0
    ) {
      return null;
    }

    if (cacheReadTokens > 0 || cacheWriteTokens > 0) {
      this.logger.debug(
        `Extracted cache usage: read=${cacheReadTokens}, write=${cacheWriteTokens}, uncached prompt=${promptTokens}`,
      );
    }

    return {
      model: modelName,
      promptTokens,
      completionTokens,
      ...(cacheReadTokens > 0 && { cacheReadTokens }),
      ...(cacheWriteTokens > 0 && { cacheWriteTokens }),
    };
  }
}
