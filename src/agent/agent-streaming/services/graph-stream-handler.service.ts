import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { ChatService } from 'src/chat/chat.service';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { AgentStateDebuggerService } from '../../services/agent-state-debugger.service';
import { AgentBillingService } from '../../services/agent-billing.service';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { AgentState } from '../../types/agent-state';
import { UiActionDto } from '../../dto/ui-action.dto';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import {
  extractTierAndAgent,
  isSubgraphEvent,
  formatNamespaceForLogging,
} from '../../utils/stream-helpers';
import { type AgentTier } from '../../types/stream-events';
import { MessageFactoryService } from './message-factory.service';
import { TokenUsageExtractorService } from './token-usage-extractor.service';
import { HierarchicalTrackingService } from './hierarchical-tracking.service';
import { CvService } from 'src/cv/cv.service';
import {
  cleanContent,
  isEmptyContent,
  hasFunctionCalls,
} from '../utils/content-filter.util';

@Injectable()
export class GraphStreamHandlerService {
  constructor(
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
    private readonly taskManagementService: TaskManagementService,
    private readonly agentStateDebuggerService: AgentStateDebuggerService,
    private readonly agentBillingService: AgentBillingService,
    private readonly messageFactory: MessageFactoryService,
    private readonly tokenUsageExtractor: TokenUsageExtractorService,
    private readonly hierarchicalTracking: HierarchicalTrackingService,
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
  ) {
    this.logger.setPath('agent/graph-stream-handler');
  }

  /**
   * Process a single chunk from the LangGraph stream.
   *
   * Architecture:
   * - Each node type is processed ONCE by its specific handler
   * - '__end__' node → handleEndNode (final message)
   * - 'tools' node → handleToolsNode (ToolMessages only)
   * - All other nodes → handleRegularMessages (AIMessages, HumanMessages)
   *
   * This ensures no duplicate processing and clear separation of concerns.
   */
  async handleGraphStreamChunk(
    chunk: Record<string, unknown>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    taskId: string,
    modelName?: string,
    createdCvIds?: Set<string>,
    maxOutputTokens?: number,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    firstAgentMessageSent?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    streamedMessageIds?: Set<string>,
    billedMessageIds?: Set<string>,
  ): Promise<number> {
    let chunkCredits = 0;

    // Detect and process subgraph events
    let namespace: string[] = [];
    let tier: AgentTier = 'supervisor';
    let agentName = agentType;
    let nodeOutput: Record<string, unknown>;
    let nodeName: string;

    if (isSubgraphEvent(chunk)) {
      const [ns, data] = chunk;
      namespace = ns;
      const tierAndAgent = extractTierAndAgent(namespace);
      tier = tierAndAgent.tier;
      agentName = tierAndAgent.agentName;

      // For subgraph events, data is still structured as { nodeName: nodeOutput }
      // Extract the node name and output from the data object
      const dataObj = data as Record<string, unknown>;
      nodeName = Object.keys(dataObj)[0];
      nodeOutput = dataObj[nodeName] as Record<string, unknown>;

      this.logger.debug(
        `Subgraph event detected - namespace: ${formatNamespaceForLogging(namespace)}, tier: ${tier}, agent: ${agentName}, node: ${nodeName}`,
      );
    } else {
      nodeName = Object.keys(chunk)[0];
      nodeOutput = chunk[nodeName] as Record<string, unknown>;
      this.logger.debug(`Regular graph event - nodeName: ${nodeName}`);
    }

    // Handle interrupt events - these are internal state management, not user-facing
    if (nodeName === '__interrupt__') {
      this.logger.debug(
        'Graph interrupted - coordinator waiting for user input. This is handled transparently.',
      );
      // Don't send anything to frontend - the coordinator's message was already sent
      // The next user message will automatically resume the graph
      return 0; // No credits for interrupt
    }

    // Track hierarchical execution
    this.hierarchicalTracking.trackHierarchicalExecution(
      nodeOutput,
      nodeName,
      agentType,
      namespace,
      tier,
      agentName,
    );

    // Extract and process token usage
    const chunkTokenUsage = this.tokenUsageExtractor.extractTokenUsageFromChunk(
      nodeOutput,
      modelName,
    );

    if (chunkTokenUsage) {
      const hierarchicalContext =
        this.hierarchicalTracking.extractHierarchicalContext(
          nodeOutput as AgentState,
          nodeName,
          agentType,
          namespace,
          tier,
        );

      // Create a unique identifier for this LLM call to prevent double-billing
      // Use the message ID from the AIMessage if available, otherwise create a composite key
      const messages = (nodeOutput as any).messages;
      const lastMessage = Array.isArray(messages)
        ? messages[messages.length - 1]
        : null;
      const messageId = lastMessage?.id;

      // Create billing key: use message ID if available, otherwise use token counts + model as fingerprint
      const billingKey =
        messageId ||
        `${chunkTokenUsage.model}-${chunkTokenUsage.promptTokens}-${chunkTokenUsage.completionTokens}`;

      // Check if we've already billed for this LLM call
      if (billedMessageIds?.has(billingKey)) {
        this.logger.debug(
          `Skipping duplicate billing for already-billed LLM call: ${billingKey} (tier: ${hierarchicalContext.tier})`,
        );
      } else {
        this.logger.debug(
          `Billing for chunk usage: ${JSON.stringify(chunkTokenUsage)} (tier: ${hierarchicalContext.tier})`,
        );

        try {
          // Calculate cost for this chunk BEFORE attempting to bill
          const chunkCost =
            this.agentBillingService['billingService'].calculateCostInCents(
              chunkTokenUsage,
            );

          this.logger.debug(
            `Pre-billing balance check: ${chunkCost.toString()} cents required for chunk`,
          );

          // Check balance BEFORE billing to prevent race condition
          // This ensures user has sufficient funds for THIS specific LLM call
          await this.agentBillingService.checkBalanceBeforeInvocation(
            authUserId,
            chunkCost,
          );

          // Balance check passed, proceed with billing
          await this.agentBillingService.processUsageBilling(
            authUserId,
            chunkTokenUsage,
            {
              sessionId,
              agentTaskId: taskId,
              agentType: agentType,
            },
          );

          chunkCredits = chunkCost.toNumber();

          // Mark this LLM call as billed
          billedMessageIds?.add(billingKey);

          this.logger.debug(
            `Hierarchical billing: ${chunkCredits.toFixed(4)} cents (tier: ${hierarchicalContext.tier}, agent: ${hierarchicalContext.activeAgent || 'none'}, model: ${chunkTokenUsage.model}, tokens: ${chunkTokenUsage.promptTokens}+${chunkTokenUsage.completionTokens}, billingKey: ${billingKey})`,
          );
        } catch (error) {
          if (error instanceof InsufficientFundsException) {
            this.logger.warn(
              `Insufficient funds for user ${authUserId} during task ${taskId}. Aborting agent.`,
            );

            // Send error message to client before aborting
            subscriber.next(
              JSON.stringify({
                event: 'error',
                data: {
                  message:
                    'Insufficient funds to continue processing. Please add funds to your account to resume.',
                  error: 'InsufficientFunds',
                  details: {
                    requiredCents: (error as any).getResponse?.()?.details
                      ?.requiredCents,
                    availableCents: (error as any).getResponse?.()?.details
                      ?.availableCents,
                    shortfallCents: (error as any).getResponse?.()?.details
                      ?.shortfallCents,
                  },
                  context: {
                    sessionId,
                    taskId,
                    tier: hierarchicalContext.tier,
                    agentType,
                    model: chunkTokenUsage?.model,
                    tokensAttempted:
                      (chunkTokenUsage?.promptTokens || 0) +
                      (chunkTokenUsage?.completionTokens || 0),
                  },
                },
              }),
            );

            // Abort the agent execution
            const task = this.taskManagementService.getTask(taskId);
            task.abortController.abort();
          }
          throw error;
        }
      }
    }

    // Record node execution for debugging
    this.agentStateDebuggerService.recordNodeExecution(
      sessionId,
      nodeName,
      chunk,
      nodeOutput,
    );

    // Capture state snapshot
    if (nodeOutput && typeof nodeOutput === 'object') {
      this.agentStateDebuggerService.captureStateSnapshot(
        sessionId,
        nodeOutput as AgentState,
        {
          nodeName,
          taskId,
          agentType,
          timestamp: new Date().toISOString(),
        },
      );
    }

    // Log hierarchical state
    this.hierarchicalTracking.logHierarchicalState(
      nodeOutput as AgentState,
      namespace,
      tier,
      agentName,
    );

    // Track shared artifacts
    this.hierarchicalTracking.trackSharedArtifacts(
      nodeOutput as AgentState,
      subscriber,
    );

    // Handle different node types with specific handlers
    // Each node type should be processed ONCE by its specific handler
    if (nodeName === '__end__') {
      this.logger.debug(`Routing to handleEndNode for node: ${nodeName}`);
      await this.handleEndNode(
        nodeOutput,
        subscriber,
        authUserId,
        sessionId,
        agentType,
        tier,
        agentName,
        chunkTokenUsage ?? undefined,
        modelName,
        maxOutputTokens,
        startTime,
        cumulativeCreditsUsed,
        chunkCredits,
        namespace,
      );
      return chunkCredits;
    }

    if (nodeName === 'tools') {
      // Tools node: only process ToolMessages
      this.logger.debug(`Routing to handleToolsNode for node: ${nodeName}`);
      await this.handleToolsNode(
        nodeOutput,
        subscriber,
        authUserId,
        sessionId,
        agentType,
        tier,
        agentName,
        createdCvIds,
        startTime,
        cumulativeCreditsUsed,
        chunkCredits,
        namespace,
      );
      return chunkCredits;
    }

    // For all other nodes (agent, routing, etc.): process AIMessages and HumanMessages
    this.logger.debug(`Routing to handleRegularMessages for node: ${nodeName}`);
    await this.handleRegularMessages(
      nodeOutput,
      subscriber,
      authUserId,
      sessionId,
      agentType,
      tier,
      agentName,
      taskId,
      chunkTokenUsage ?? undefined,
      modelName,
      maxOutputTokens,
      startTime,
      cumulativeCreditsUsed,
      chunkCredits,
      firstAgentMessageSent,
      contextChanged,
      currentContext,
      previousContext,
      streamedMessageIds,
      nodeName,
      namespace,
    );

    return chunkCredits;
  }

  private async handleEndNode(
    nodeOutput: Record<string, unknown>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    tier: AgentTier,
    agentName: string,
    chunkTokenUsage?: {
      model: string;
      promptTokens: number;
      completionTokens: number;
    },
    modelName?: string,
    maxOutputTokens?: number,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    chunkCredits?: number,
    namespace?: string[],
  ): Promise<void> {
    const nodeOutputWithEndMessages = nodeOutput as {
      messages?: Array<{ content: string }>;
    };
    const finalMessage =
      nodeOutputWithEndMessages.messages?.[
        nodeOutputWithEndMessages.messages.length - 1
      ]?.content || '';

    const elapsedTime = startTime ? (Date.now() - startTime) / 1000 : undefined;
    const totalCredits =
      cumulativeCreditsUsed !== undefined
        ? cumulativeCreditsUsed + (chunkCredits || 0)
        : undefined;

    const agentMessage = this.messageFactory.createAgentMessage(
      authUserId,
      sessionId,
      agentType,
      finalMessage,
      chunkTokenUsage,
      modelName,
      maxOutputTokens,
      elapsedTime,
      totalCredits,
      undefined, // contextMetadata - not applicable for __end__ node (final summary)
      {
        tier,
        agentName,
        node: '__end__',
        namespace,
      },
    );

    subscriber.next(
      JSON.stringify({
        event: 'message',
        data: { ...agentMessage, tier, agentName },
      }),
    );
    await this.persistMessage(agentMessage);
  }

  private async handleToolsNode(
    nodeOutput: Record<string, unknown>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    tier: AgentTier,
    agentName: string,
    createdCvIds?: Set<string>,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    chunkCredits?: number,
    namespace?: string[],
  ): Promise<void> {
    const nodeOutputWithToolMessages = nodeOutput as {
      messages?: Array<{
        content: string;
        constructor: { name: string };
        name: string;
        tool_call_id: string;
      }>;
    };

    if (!nodeOutputWithToolMessages.messages) return;

    this.logger.debug(
      `Processing tools node with ${nodeOutputWithToolMessages.messages.length} messages`,
    );

    for (const message of nodeOutputWithToolMessages.messages) {
      if (!message.content) continue;

      this.logger.debug(`Processing tool response...`);

      let toolResultContent = message.content;
      try {
        const parsedResponse: {
          uiAction?: UiActionDto;
          summary?: string;
        } = JSON.parse(message.content) as {
          uiAction?: UiActionDto;
          summary?: string;
        };

        if (parsedResponse.uiAction) {
          // Track CV creation
          if (
            parsedResponse.uiAction.type === 'FOCUS_CV' &&
            parsedResponse.uiAction.payload?.cvId &&
            createdCvIds
          ) {
            const cvId = parsedResponse.uiAction.payload.cvId as string;
            createdCvIds.add(cvId);
            this.logger.debug(
              `Tracked CV creation for thumbnail generation: ${cvId}`,
            );
          }

          subscriber.next(
            JSON.stringify({
              event: 'ui_action',
              data: { ...parsedResponse.uiAction, tier, agentName },
            }),
          );
          toolResultContent =
            parsedResponse.summary ?? 'Tool execution complete.';
        }
      } catch {
        // Not JSON, treat as plain text
      }

      const elapsedTime = startTime
        ? (Date.now() - startTime) / 1000
        : undefined;
      const totalCredits =
        cumulativeCreditsUsed !== undefined
          ? cumulativeCreditsUsed + (chunkCredits || 0)
          : undefined;

      const toolResponseMessage = this.messageFactory.createToolResultMessage(
        authUserId,
        sessionId,
        agentType,
        message.name,
        toolResultContent,
        message.tool_call_id,
        elapsedTime,
        totalCredits,
        {
          tier,
          agentName,
          node: 'tools',
          namespace,
        },
      );

      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: { ...toolResponseMessage, tier, agentName },
        }),
      );
      await this.persistMessage(toolResponseMessage);
    }
  }

  private async handleRegularMessages(
    nodeOutput: Record<string, unknown>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    tier: AgentTier,
    agentName: string,
    taskId: string,
    chunkTokenUsage?: {
      model: string;
      promptTokens: number;
      completionTokens: number;
    },
    modelName?: string,
    maxOutputTokens?: number,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    chunkCredits?: number,
    firstAgentMessageSent?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    streamedMessageIds?: Set<string>,
    nodeName?: string,
    namespace?: string[],
  ): Promise<void> {
    const nodeOutputWithMessagesAndPause = nodeOutput as {
      messages?: Array<{
        id?: string;
        content:
          | string
          | Array<{
              type: string;
              text?: string;
              functionCall?: { name: string; args: unknown };
            }>;
        constructor: { name: string };
        tool_calls?: Array<{ id: string; name: string; args: unknown }>;
        _getType?: () => string;
      }>;
      is_paused?: boolean;
    };

    if (!nodeOutputWithMessagesAndPause.messages) return;

    for (const message of nodeOutputWithMessagesAndPause.messages) {
      // Skip messages that have already been streamed (prevents duplication from subgraph state merging)
      if (message.id && streamedMessageIds?.has(message.id)) {
        this.logger.debug(
          `Skipping already-streamed message with ID: ${message.id}`,
        );
        continue;
      }

      // Skip system feedback messages (internal error messages for agent eyes only)
      const additionalKwargs = (message as any).additional_kwargs;
      if (additionalKwargs?.is_system_feedback === true) {
        this.logger.debug(
          `Skipping system feedback message (internal agent feedback)`,
        );
        continue;
      }

      // Skip ToolMessages and HumanMessages - they should not be processed as agent responses
      // ToolMessages are handled by handleToolsNode
      // HumanMessages are user input, not agent output
      const messageType = message.constructor?.name || '';
      const messageRole = (message as any).role;

      if (messageType === 'ToolMessage' || messageRole === 'tool') {
        this.logger.debug(
          `Skipping ToolMessage in handleRegularMessages (type: ${messageType}, role: ${messageRole})`,
        );
        continue;
      }

      if (messageType === 'HumanMessage' || messageRole === 'human') {
        this.logger.debug(
          `Skipping HumanMessage in handleRegularMessages (type: ${messageType}, role: ${messageRole})`,
        );
        continue;
      }

      // Mark this message as streamed
      if (message.id) {
        streamedMessageIds?.add(message.id);
      }

      // Check if this message has tool calls (both explicit and embedded in content)
      const hasExplicitToolCalls =
        (message instanceof AIMessage || message instanceof AIMessageChunk) &&
        message.tool_calls?.length;

      // Check for embedded function calls in content (JSON-encoded)
      const hasEmbeddedFunctionCalls =
        message.content && hasFunctionCalls(message.content);

      if (hasEmbeddedFunctionCalls) {
        this.logger.debug(
          `Detected embedded function calls in message content (node: ${nodeName}, tier: ${tier})`,
        );
      }

      // Handle content - the cleanContent function will filter out functionCall items
      // from JSON-encoded content arrays while preserving text content
      // Only process content if it exists and isn't purely function calls
      if (message.content) {
        // Clean the content first to see if there's any actual text
        const cleanedContent = cleanContent(
          typeof message.content === 'string'
            ? message.content
            : JSON.stringify(message.content),
        );

        // Only handle content if there's actual text after filtering
        if (!isEmptyContent(cleanedContent)) {
          await this.handleMessageContent(
            message.content,
            subscriber,
            authUserId,
            sessionId,
            agentType,
            tier,
            agentName,
            chunkTokenUsage,
            modelName,
            maxOutputTokens,
            startTime,
            cumulativeCreditsUsed,
            chunkCredits,
            firstAgentMessageSent,
            contextChanged,
            currentContext,
            previousContext,
            nodeName,
            namespace,
          );
        } else if (hasEmbeddedFunctionCalls) {
          this.logger.debug(
            `Skipping content that only contains function calls (node: ${nodeName}, tier: ${tier})`,
          );
        }
      }

      // Handle explicit tool calls
      if (hasExplicitToolCalls && message.tool_calls) {
        await this.handleToolCalls(
          message.tool_calls,
          subscriber,
          authUserId,
          sessionId,
          agentType,
          tier,
          agentName,
          startTime,
          cumulativeCreditsUsed,
          chunkCredits,
          nodeName,
          namespace,
        );
      }
    }

    // Handle pause state
    if (nodeOutputWithMessagesAndPause.is_paused) {
      subscriber.next(
        JSON.stringify({
          event: 'pause',
          data: { message: 'Waiting for user feedback.' },
        }),
      );
      await this.taskManagementService.pauseTask(taskId);
      await this.taskManagementService.saveGraphState(taskId, nodeOutput);
    }
  }

  private async handleMessageContent(
    content: string | Array<{ type: string; text?: string }>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    tier: AgentTier,
    agentName: string,
    chunkTokenUsage?: {
      model: string;
      promptTokens: number;
      completionTokens: number;
    },
    modelName?: string,
    maxOutputTokens?: number,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    chunkCredits?: number,
    firstAgentMessageSent?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    nodeName?: string,
    namespace?: string[],
  ): Promise<void> {
    const elapsedTime = startTime ? (Date.now() - startTime) / 1000 : undefined;
    const totalCredits =
      cumulativeCreditsUsed !== undefined
        ? cumulativeCreditsUsed + (chunkCredits || 0)
        : undefined;

    const contextMetadata = this.messageFactory.getContextMetadata(
      firstAgentMessageSent,
      contextChanged,
      currentContext,
      previousContext,
    );

    if (typeof content === 'string') {
      // Clean content: parse JSON, remove reasoning tags, trim whitespace
      const actualContent = cleanContent(content);

      // Skip empty or whitespace-only content
      if (isEmptyContent(content)) {
        this.logger.debug('Skipping empty content message after filtering');
        return;
      }

      // Log if content was modified
      if (actualContent !== content) {
        this.logger.debug(
          `Content filtered: original length ${content.length}, filtered length ${actualContent.length}`,
        );
      }

      const agentMessage = this.messageFactory.createAgentMessage(
        authUserId,
        sessionId,
        agentType,
        actualContent,
        chunkTokenUsage,
        modelName,
        maxOutputTokens,
        elapsedTime,
        totalCredits,
        contextMetadata,
        {
          tier,
          agentName,
          node: nodeName,
          namespace,
        },
      );
      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: { ...agentMessage, tier, agentName },
        }),
      );
      await this.persistMessage(agentMessage);
    } else if (Array.isArray(content)) {
      for (const contentItem of content) {
        if (contentItem.type === 'text' && contentItem.text) {
          // Clean content: remove reasoning tags, trim whitespace
          const cleanText = cleanContent(contentItem.text);

          // Skip empty content after filtering
          if (isEmptyContent(contentItem.text)) {
            this.logger.debug(
              'Skipping empty array content item after filtering',
            );
            continue;
          }

          // Log if content was modified
          if (cleanText !== contentItem.text) {
            this.logger.debug(
              `Array content filtered: original length ${contentItem.text.length}, filtered length ${cleanText.length}`,
            );
          }

          const textMessage = this.messageFactory.createAgentMessage(
            authUserId,
            sessionId,
            agentType,
            cleanText,
            chunkTokenUsage,
            modelName,
            maxOutputTokens,
            elapsedTime,
            totalCredits,
            contextMetadata,
            {
              tier,
              agentName,
              node: nodeName,
              namespace,
            },
          );
          subscriber.next(
            JSON.stringify({
              event: 'message',
              data: { ...textMessage, tier, agentName },
            }),
          );
          await this.persistMessage(textMessage);
        }
      }
    }
  }

  private async handleToolCalls(
    toolCalls: Array<{ id: string; name: string; args: unknown }>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    tier: AgentTier,
    agentName: string,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    chunkCredits?: number,
    nodeName?: string,
    namespace?: string[],
  ): Promise<void> {
    const elapsedTime = startTime ? (Date.now() - startTime) / 1000 : undefined;
    const totalCredits =
      cumulativeCreditsUsed !== undefined
        ? cumulativeCreditsUsed + (chunkCredits || 0)
        : undefined;

    for (const toolCall of toolCalls) {
      const toolCallMessage = this.messageFactory.createToolCallMessage(
        authUserId,
        sessionId,
        agentType,
        toolCall,
        elapsedTime,
        totalCredits,
        {
          tier,
          agentName,
          node: nodeName,
          namespace,
        },
      );
      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: { ...toolCallMessage, tier, agentName },
        }),
      );
      await this.persistMessage(toolCallMessage);
    }
  }

  private async persistMessage(
    message: Parameters<typeof this.chatService.addMessage>[0],
  ): Promise<void> {
    try {
      await this.chatService.addMessage(message);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to persist message: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
