import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { BaseMessage } from '@langchain/core/messages';
import { LoggerService } from 'src/logger/logger.service';
import { ChatService } from 'src/chat/chat.service';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { AgentStateDebuggerService } from '../../services/agent-state-debugger.service';
import { AgentBillingService } from '../../services/agent-billing.service';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { AgentState } from '../../types/agent-state';
import { UiActionDto } from '../../dto/ui-action.dto';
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
import { detectToolCalls } from '../../utils/tool-call-detection.util';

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
      const messages = nodeOutput.messages as unknown[];
      const lastMessage =
        Array.isArray(messages) && messages.length > 0
          ? (messages[messages.length - 1] as { id?: string })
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
            const response = error.getResponse() as {
              details?: {
                requiredCents: number;
                availableCents: number;
                shortfallCents: number;
              };
            };

            subscriber.next(
              JSON.stringify({
                event: 'error',
                data: {
                  message:
                    'Insufficient funds to continue processing. Please add funds to your account to resume.',
                  error: 'InsufficientFunds',
                  details: {
                    requiredCents: response.details?.requiredCents,
                    availableCents: response.details?.availableCents,
                    shortfallCents: response.details?.shortfallCents,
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

            // Abort the agent execution due to insufficient funds
            const task = this.taskManagementService.getTask(taskId);
            task.abortController.abort('INSUFFICIENT_FUNDS');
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
        additional_kwargs?: Record<string, unknown>;
        role?: string;
      }>;
      is_paused?: boolean;
    };

    if (!nodeOutputWithMessagesAndPause.messages) return;

    // CRITICAL FIX: Only process NEW messages from this node execution
    // nodeOutput.messages contains the FULL conversation history (all messages in state)
    // But we should only stream messages that were ADDED by this specific node
    // LangGraph nodes return updates, not full state - the messages array should only contain new messages
    // However, when a subgraph exits, the full state gets merged back, causing old messages to appear
    
    // Strategy: Use streamedMessageIds to track what we've already sent
    // If a message has an ID and we've seen it before, skip it
    // This prevents re-streaming old messages when coordinator exits and returns to supervisor

    for (const message of nodeOutputWithMessagesAndPause.messages) {
      // Skip messages that have already been streamed (prevents duplication from subgraph state merging)
      if (message.id && streamedMessageIds?.has(message.id)) {
        this.logger.debug(
          `Skipping already-streamed message with ID: ${message.id} (node: ${nodeName}, tier: ${tier})`,
        );
        continue;
      }

      // Log if message has no ID (potential issue for deduplication)
      if (!message.id) {
        this.logger.warn(
          `Message has no ID - cannot deduplicate (node: ${nodeName}, tier: ${tier}, type: ${message.constructor?.name || message.role})`,
        );
      } else {
        this.logger.debug(
          `Processing message with ID: ${message.id} (node: ${nodeName}, tier: ${tier}, streamedIds size: ${streamedMessageIds?.size || 0})`,
        );
      }

      // Skip system feedback messages (internal error messages for agent eyes only)
      const additionalKwargs = message.additional_kwargs;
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
      const messageRole = message.role;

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

      // Use unified detection to check for tool calls in ALL formats
      // Cast to BaseMessage for type compatibility
      const detection = detectToolCalls(message as unknown as BaseMessage);

      if (detection.hasToolCalls) {
        this.logger.debug(
          `Detected tool calls in message (formats: ${detection.formats.join(', ')}, node: ${nodeName}, tier: ${tier})`,
        );
      }

      // Handle text content if present
      // detection.textContent has already been filtered and cleaned
      if (detection.hasTextContent) {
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
          detection.textContent, // Pass pre-cleaned text
        );
      } else if (detection.hasToolCalls) {
        this.logger.debug(
          `Skipping content that only contains tool calls (node: ${nodeName}, tier: ${tier})`,
        );
      }

      // Handle tool calls - now includes ALL formats (tool_calls, additional_kwargs, functionCall, XML, etc.)
      // Deduplicate tool calls: if both tool_calls and functionCall formats are present,
      // prefer tool_calls (has proper IDs) and skip functionCall duplicates
      if (detection.hasToolCalls && detection.toolCalls.length > 0) {
        const hasStandardFormat = detection.formats.includes('tool_calls');
        const hasFunctionCallFormat = detection.formats.includes(
          'content.functionCall',
        );

        let toolCallsToHandle = detection.toolCalls;

        // If both formats present, filter out functionCall duplicates
        if (hasStandardFormat && hasFunctionCallFormat) {
          const standardToolCalls = detection.toolCalls.filter(
            (tc) => !tc.id.startsWith('functionCall_'),
          );
          this.logger.debug(
            `Deduplicating tool calls: ${detection.toolCalls.length} total, ${standardToolCalls.length} after removing functionCall duplicates`,
          );
          toolCallsToHandle = standardToolCalls;
        }

        await this.handleToolCalls(
          toolCallsToHandle,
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
    cleanedText?: string, // Pre-cleaned text from detectToolCalls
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

    // Use pre-cleaned text from detectToolCalls
    // This has already been filtered and cleaned:
    // - Tool calls removed (all formats)
    // - Escape sequences unescaped (\n, \t, \r)
    // - Reasoning tags removed (<think>, etc.)
    // - Whitespace trimmed
    const actualContent = cleanedText || '';

    // Skip empty content
    if (!actualContent || actualContent.trim().length === 0) {
      this.logger.debug('Skipping empty content message after filtering');
      return;
    }

    // Log if content was modified
    const originalLength =
      typeof content === 'string'
        ? content.length
        : JSON.stringify(content).length;
    if (actualContent.length !== originalLength) {
      this.logger.debug(
        `Content filtered: original length ${originalLength}, filtered length ${actualContent.length}`,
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
