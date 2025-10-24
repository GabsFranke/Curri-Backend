import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ChatService } from 'src/chat/chat.service';
import { ChatRole } from '@prisma/client';
import { ModelsConfigService } from 'src/models-config/models-config.service';

/**
 * Token usage information returned from LLM invocation
 */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/**
 * Result of session summarization
 */
export interface SummarizationResult {
  summary: string;
  tokenUsage: TokenUsage;
}

@Injectable()
export class SummarizationAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
    private readonly modelsConfigService: ModelsConfigService,
  ) {
    this.logger.setPath('agent/summarization');
  }

  /**
   * Summarize a chat session into a concise summary
   * @param auth0UserId User ID
   * @param sessionId Session ID to summarize
   * @param originalTokenCount The actual token count from the session (from token usage tracking)
   * @returns Summary string and token usage
   */
  async summarizeSession(
    auth0UserId: string,
    sessionId: string,
    originalTokenCount: number,
    activeModelId?: string,
  ): Promise<SummarizationResult> {
    this.logger.log(
      `Starting summarization for session ${sessionId}, user ${auth0UserId}, original tokens: ${originalTokenCount}`,
    );

    // 1. Fetch all messages from the session
    const messagesResult = await this.chatService.getMessages(
      auth0UserId,
      sessionId,
    );

    if (!messagesResult.success) {
      this.logger.error(
        `Failed to fetch messages for session ${sessionId}: ${messagesResult.error.message}`,
      );
      throw new InternalServerErrorException(
        'Failed to fetch session messages for summarization',
      );
    }

    const allMessages = messagesResult.data;
    this.logger.debug(
      `Fetched ${allMessages.length} messages for summarization`,
    );

    // 2. Format all messages for summarization, including tool calls and results.
    this.logger.debug(
      `Formatting all ${allMessages.length} messages for distillation.`,
    );

    if (allMessages.length === 0) {
      throw new InternalServerErrorException('No messages found to summarize');
    }

    // Format messages into a conversation string
    const conversationText = allMessages
      .map((msg) => {
        // Simple role-based labeling
        const roleLabel = msg.role.charAt(0) + msg.role.slice(1).toLowerCase();
        let content = msg.content;

        // For tool calls/results, the content is often stringified JSON.
        // We'll keep it structured for the prompt.
        if (
          msg.role === ChatRole.TOOL_CALL ||
          msg.role === ChatRole.TOOL_RESULT
        ) {
          try {
            // Pretty-print JSON for better readability in the prompt
            const parsed = JSON.parse(content) as unknown;
            content = JSON.stringify(parsed, null, 2);
          } catch {
            // Ignore if it's not valid JSON
          }
        }
        return `${roleLabel}: ${content}`;
      })
      .join('\n\n');

    // Calculate target token count
    const allModels = this.modelsConfigService.getAvailableModels();
    const activeModel = allModels.find((m) => m.id === activeModelId);
    // Fallback to a safe default if the model isn't found
    const maxContextLength = activeModel?.maxContextLength || 200000;

    const targetTokenCount = this.calculateTargetTokenCount(maxContextLength);

    this.logger.debug(
      `Original token count: ${originalTokenCount}, target: ${targetTokenCount}`,
    );

    // 3. Create summarization prompt
    const prompt = this.createSummarizationPrompt(
      conversationText,
      targetTokenCount,
    );

    // 4. Invoke Gemini's fast model via LlmProxyService
    try {
      const llm = this.llmProxyService.getChatModel('fast', 'gemini', {
        temperature: 0.3, // Lower temperature for more focused summarization
      });

      this.logger.debug('Invoking LLM for summarization');
      const response = await llm.invoke(prompt);

      // Extract token usage from response metadata
      let tokenUsage: TokenUsage = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
      };

      // Try to extract token usage from response metadata
      const responseWithMetadata = response as {
        response_metadata?: {
          tokenUsage?: {
            promptTokens: number;
            completionTokens: number;
            totalTokens: number;
          };
        };
        usage_metadata?: {
          input_tokens: number;
          output_tokens: number;
          total_tokens: number;
        };
      };

      if (responseWithMetadata.response_metadata?.tokenUsage) {
        const usage = responseWithMetadata.response_metadata.tokenUsage;
        tokenUsage = {
          promptTokens: usage.promptTokens || 0,
          completionTokens: usage.completionTokens || 0,
          totalTokens: usage.totalTokens || 0,
        };
      } else if (responseWithMetadata.usage_metadata) {
        const usage = responseWithMetadata.usage_metadata;
        tokenUsage = {
          promptTokens: usage.input_tokens || 0,
          completionTokens: usage.output_tokens || 0,
          totalTokens: usage.total_tokens || 0,
        };
      }

      const summary =
        typeof response.content === 'string'
          ? response.content
          : JSON.stringify(response.content);

      this.logger.log(
        `Summarization complete. Token usage: ${tokenUsage.totalTokens} (prompt: ${tokenUsage.promptTokens}, completion: ${tokenUsage.completionTokens})`,
      );

      return {
        summary,
        tokenUsage,
      };
    } catch (error) {
      this.logger.error(
        `LLM invocation failed during summarization: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new InternalServerErrorException(
        'Failed to generate summary using LLM',
      );
    }
  }

  /**
   * Creates a prompt to "distill" a conversation history for an AI agent.
   *
   * **Prompt Design Philosophy:**
   * The goal is not a human-readable summary, but a compressed, agent-readable "state checkpoint".
   * This distilled history allows a new agent instance to seamlessly continue the task by understanding
   * the full sequence of events, including tool calls, successes, and failures.
   *
   * **Key Design Decisions:**
   * 1.  **State Preservation**: The primary goal is to retain all information necessary for the agent to resume its work, such as IDs, user selections, and file paths.
   * 2.  **Error Propagation**: Failures and errors from tool calls are critical context. They must be included to prevent the next agent from repeating mistakes.
   * 3.  **Sequence of Events**: The summary must accurately reflect the order of operations, including the final successful step and what the agent was attempting next.
   * 4.  **Condensation, Not Omission**: The prompt instructs the LLM to shorten the history by removing conversational fluff (greetings, confirmations) while retaining all factual and operational details from user, agent, and tool messages.
   * 5.  **Actionable Outcome**: The summary should conclude with a clear indication of the last known state and the logical next step.
   *
   * @param conversationText The formatted conversation text, including all message roles.
   * @param targetTokenCount Target token count for the summary.
   * @returns The prompt string to send to the LLM.
   */
  private createSummarizationPrompt(
    conversationText: string,
    targetTokenCount: number,
  ): string {
    return `You are an expert AI assistant specializing in distilling conversation histories into a concise state checkpoint for another AI agent.
Your task is to analyze the entire conversation history—including user requests, agent responses, tool calls, and tool results—and create a compressed, factual narrative that allows a new agent instance to seamlessly continue the work.

**Context: Agent Types & Their Workflows**
The conversation may involve one of these specialized agents:
- **CV Writer Agent**: Creates/edits CVs, uses templates, tailors content to job descriptions
- **Profile Builder Agent**: Manages user profile data (experience, education, skills, etc.)
- **Template Designer Agent**: Creates/modifies CV templates with HTML/CSS and style systems
- **Profile Importer Agent**: Imports resume data into user profiles

**Instructions:**
1.  **Preserve the Full Sequence**: Do not skip steps. Condense the narrative of the entire interaction in chronological order.

2.  **Retain Critical State**: Your summary MUST include key data points like:
    - **All generated IDs** (CRITICAL - these are the primary keys for resuming work):
      - \`cvId\`: CV document identifiers
      - \`templateId\`: Template identifiers
      - \`sessionId\`: Chat session identifiers
      - \`itemId\`: Profile item identifiers (experience, education, etc.)
      - Any other entity IDs returned by tools
    - **User selections and preferences**:
      - Template choices and style selections
      - Job descriptions and target roles
      - Section visibility preferences
      - Customization requests
    - **Workflow state indicators**:
      - Which workflow stage the agent was in (e.g., "template selection", "content population", "style customization")
      - Which sections have been completed vs. pending
      - Any multi-step operations in progress
    - **Tool execution results**:
      - Successful tool calls and their return values
      - Failed tool calls with error messages
      - Data fetched from tools (user profile, CV content, templates)
    
    **Format IDs prominently** (e.g., "Created CV with cvId: abc123", "Using templateId: xyz789") to make them easily identifiable.

3.  **Highlight Tool Outcomes**: Explicitly mention the success or failure of each significant tool call. If a tool failed, you MUST state the reason for the failure. This is critical context for the next agent to avoid repeating mistakes.

4.  **Identify the Last Known State**: Clearly describe:
    - The last successful action completed by the agent
    - Any entities created (with their IDs)
    - The current workflow stage
    - What data is currently loaded in context

5.  **Determine the Next Logical Step**: Conclude by stating:
    - What the agent was likely trying to do next
    - What the user's last request implies
    - Any pending operations or user decisions needed

6.  **Be Concise but Complete**: Aggressively remove conversational fluff (e.g., "Great!", "Okay, I'll do that now", "Let me help you with that") but retain all operational details. The output should be a dense, factual briefing.

7.  **Target Length**: Keep the summary to approximately ${targetTokenCount} tokens (about ${Math.ceil(
      targetTokenCount / 4,
    )} words).

**Critical Data Extraction Priority:**
When summarizing, prioritize extracting and preserving (in order of importance):
1. **Entity IDs** from tool results (cvId, templateId, itemId, etc.) - MOST CRITICAL
2. **Workflow stage** and completion status
3. **User inputs** (job descriptions, company names, role titles, style preferences)
4. **Completed operations** (created, updated, deleted, generated) with their results
5. **Failed operations** and their error messages
6. **Pending decisions** or user confirmations needed
7. **Current context** (what data is loaded, what the agent knows)

**Format Guidelines:**
- Start with the most critical information (IDs and current state)
- Use structured format: "Entity: value" for easy parsing
- Group related information together
- End with clear next steps

**Full Conversation History to Distill:**

${conversationText}

**Distilled State Checkpoint:**`;
  }

  /**
   * Calculate target token count for summary (10% of max context length)
   * @param maxContextLength The active model's maximum context length
   * @returns Target token count for summary
   */
  private calculateTargetTokenCount(maxContextLength: number): number {
    return Math.ceil(maxContextLength * 0.1);
  }
}
