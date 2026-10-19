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
import {
  extractTierAndAgent,
  isSubgraphEvent,
  formatNamespaceForLogging,
} from '../../utils/stream-helpers';
import { type AgentTier } from '../../types/stream-events';
import { MessageFactoryService } from './message-factory.service';
import { TokenUsageExtractorService } from './token-usage-extractor.service';
import { HierarchicalTrackingService } from './hierarchical-tracking.service';
import { UiActionQueueService } from './ui-action-queue.service';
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
    private readonly uiActionQueue: UiActionQueueService,
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
  ) {}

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
    touchedCvIds?: Set<string>,
    maxOutputTokens?: number,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    contextAlreadyAdded?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    streamedMessageIds?: Set<string>,
    billedMessageIds?: Set<string>,
  ): Promise<{ chunkCredits: number; contextAdded: boolean }> {
    let chunkCredits = 0;
    let contextWasAdded = contextAlreadyAdded || false;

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
      return { chunkCredits: 0, contextAdded: contextWasAdded }; // No credits for interrupt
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
        `${chunkTokenUsage.model}-${chunkTokenUsage.promptTokens}-${chunkTokenUsage.completionTokens}-${chunkTokenUsage.cacheReadTokens ?? 0}-${chunkTokenUsage.cacheWriteTokens ?? 0}`;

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
            `Hierarchical billing: ${chunkCredits.toFixed(4)} cents (tier: ${hierarchicalContext.tier}, agent: ${hierarchicalContext.activeAgent || 'none'}, model: ${chunkTokenUsage.model}, tokens: ${chunkTokenUsage.promptTokens}+${chunkTokenUsage.completionTokens}, cache read/write: ${chunkTokenUsage.cacheReadTokens ?? 0}/${chunkTokenUsage.cacheWriteTokens ?? 0}, billingKey: ${billingKey})`,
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
                      (chunkTokenUsage?.completionTokens || 0) +
                      (chunkTokenUsage?.cacheReadTokens || 0) +
                      (chunkTokenUsage?.cacheWriteTokens || 0),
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
      return { chunkCredits, contextAdded: contextWasAdded };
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
        touchedCvIds,
        startTime,
        cumulativeCreditsUsed,
        chunkCredits,
        namespace,
      );
      return { chunkCredits, contextAdded: contextWasAdded };
    }

    // For all other nodes (agent, routing, etc.): process AIMessages and HumanMessages
    this.logger.debug(`Routing to handleRegularMessages for node: ${nodeName}`);
    const contextAddedInRegularMessages = await this.handleRegularMessages(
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
      contextAlreadyAdded,
      contextChanged,
      currentContext,
      previousContext,
      streamedMessageIds,
      nodeName,
      namespace,
    );

    // Track if context was added
    if (contextAddedInRegularMessages) {
      contextWasAdded = true;
    }

    return { chunkCredits, contextAdded: contextWasAdded };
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
    touchedCvIds?: Set<string>,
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
      let contextMetadata: Record<string, unknown> | undefined;

      try {
        const parsedResponse: {
          summary?: string;
          context_metadata?: Record<string, unknown>;
          shared_artifacts?: { cvId?: unknown };
        } = JSON.parse(message.content) as {
          summary?: string;
          context_metadata?: Record<string, unknown>;
          shared_artifacts?: { cvId?: unknown };
        };

        // create_cv_metadata and every BaseCvTool publish the CV they acted on
        // here, which is the only signal available for a CV created mid-run.
        const toolCvId = parsedResponse.shared_artifacts?.cvId;
        if (typeof toolCvId === 'string' && toolCvId.length > 0) {
          touchedCvIds?.add(toolCvId);
        }

        // Extract context_metadata if present
        if (parsedResponse.context_metadata) {
          contextMetadata = parsedResponse.context_metadata;
          this.logger.debug(
            `Extracted context_metadata from tool result: ${JSON.stringify(contextMetadata)}`,
          );
        }

        // Use summary if present, otherwise use full content
        if (parsedResponse.summary) {
          toolResultContent = parsedResponse.summary;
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
        contextMetadata, // Pass context_metadata to be included in message metadata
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
    contextAlreadyAdded?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    streamedMessageIds?: Set<string>,
    nodeName?: string,
    namespace?: string[],
  ): Promise<boolean> {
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

    if (!nodeOutputWithMessagesAndPause.messages) return false; // No context added if no messages

    // CRITICAL FIX: Only process NEW messages from this node execution
    //
    // PROBLEM: When a subgraph (coordinator) completes and returns to parent (supervisor),
    // LangGraph merges the full state back. The supervisor's agent node then processes
    // ALL messages in state, creating duplicate responses.
    //
    // SOLUTION: Multi-layered deduplication strategy:
    // 1. Track message IDs globally across all tiers (handles same message re-streamed)
    // 2. Track tool call IDs globally (handles tool calls with same ID but new message wrapper)
    // 3. Detect coordinator state bubble-ups (handles messages with NEW IDs from completed coordinators)
    //
    // This handles three scenarios:
    // 1. Normal deduplication: Same message appears multiple times in same tier
    // 2. Tool call deduplication: Same tool call appears with different message wrapper
    // 3. Coordinator completion: Messages from coordinator re-appear at supervisor level with new IDs

    // Count how many messages we're processing vs skipping for debugging
    let processedCount = 0;
    let skippedCount = 0;
    let contextWasAdded = contextAlreadyAdded || false;

    for (const message of nodeOutputWithMessagesAndPause.messages) {
      // Skip messages that have already been streamed (prevents duplication from subgraph state merging)
      if (message.id && streamedMessageIds?.has(message.id)) {
        skippedCount++;
        this.logger.debug(
          `Skipping already-streamed message with ID: ${message.id} (node: ${nodeName}, tier: ${tier}, namespace: ${namespace?.join(' > ') || 'none'})`,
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

      processedCount++;

      // CRITICAL FIX: Detect state bubble-ups from completed subgraphs
      // When a subgraph (coordinator or specialist) completes, LangGraph merges its state back to parent.
      // These messages appear at parent level with:
      // - node: child agent name (e.g., "application_coordinator", "cv_assembler")
      // - tier: parent tier (e.g., "supervisor" for coordinator, "coordinator" for specialist)
      // - namespace: parent namespace (e.g., [] for supervisor, ["application_coordinator"] for coordinator)
      // - NEW message IDs (different from original)
      //
      // We detect these by checking if the node name doesn't match the expected tier.
      // These are state merges, not new messages, so we should skip them.

      // Case 1: Coordinator → Supervisor bubble-up
      const isCoordinatorNode = nodeName?.includes('_coordinator');
      const isSupervisorTier = tier === 'supervisor';
      const hasEmptyNamespace = !namespace || namespace.length === 0;

      if (isCoordinatorNode && isSupervisorTier && hasEmptyNamespace) {
        // This is a coordinator state bubble-up - skip it
        this.logger.debug(
          `Skipping coordinator→supervisor state bubble-up (node: ${nodeName}, tier: ${tier}, message ID: ${message.id})`,
        );
        skippedCount++;
        processedCount--; // Undo the increment
        continue;
      }

      // Case 2: Specialist → Coordinator bubble-up
      // When a specialist completes (especially in delegate_sequence), its state merges back to coordinator.
      // The event shows:
      // - node: specialist name (e.g., "cv_assembler", "job_analyst", "content_tailor")
      // - tier: "coordinator" (parent tier)
      // - namespace: ["application_coordinator"] or ["design_coordinator"] (parent namespace)
      //
      // Detect by checking if we're at coordinator tier but processing a specialist node name.
      // Specialist nodes don't include "_coordinator" or "_specialist" suffix in node names.
      const isCoordinatorTier = tier === 'coordinator';
      const hasCoordinatorNamespace =
        namespace &&
        namespace.length === 1 &&
        namespace[0].includes('_coordinator');
      const isNotCoordinatorNodeName =
        nodeName && !nodeName.includes('_coordinator');
      const isNotToolsOrSpecialNode =
        nodeName !== 'tools' &&
        nodeName !== 'agent' &&
        nodeName !== 'sequence_router' &&
        nodeName !== 'wait_for_user';

      if (
        isCoordinatorTier &&
        hasCoordinatorNamespace &&
        isNotCoordinatorNodeName &&
        isNotToolsOrSpecialNode
      ) {
        // This is likely a specialist state bubble-up - skip it
        this.logger.debug(
          `Skipping specialist→coordinator state bubble-up (node: ${nodeName}, tier: ${tier}, namespace: ${namespace?.join(' > ')}, message ID: ${message.id})`,
        );
        skippedCount++;
        processedCount--; // Undo the increment
        continue;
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

      // CRITICAL: Also track tool call IDs to prevent duplication when coordinator completes
      // When a coordinator subgraph completes, its messages (including tool calls) are merged
      // back to supervisor state. These tool calls have the same tool_call_id but appear as
      // new messages at supervisor level. We must deduplicate them.
      let hasAlreadyStreamedToolCalls = false;
      if (detection.hasToolCalls && detection.toolCalls.length > 0) {
        // Check if ALL tool calls in this message have already been streamed
        const allToolCallsStreamed = detection.toolCalls.every((tc) =>
          streamedMessageIds?.has(tc.id),
        );

        if (allToolCallsStreamed) {
          this.logger.debug(
            `Skipping message with already-streamed tool calls (IDs: ${detection.toolCalls.map((tc) => tc.id).join(', ')}, node: ${nodeName}, tier: ${tier}, namespace: ${namespace?.join(' > ') || 'none'})`,
          );
          hasAlreadyStreamedToolCalls = true;
        } else {
          // Mark new tool calls as streamed
          for (const toolCall of detection.toolCalls) {
            if (!streamedMessageIds?.has(toolCall.id)) {
              streamedMessageIds?.add(toolCall.id);
              this.logger.debug(
                `Tracking tool call ID: ${toolCall.id} (node: ${nodeName}, tier: ${tier}, streamedIds size: ${streamedMessageIds?.size || 0})`,
              );
            }
          }
        }
      }

      // Skip this message if all its tool calls have already been streamed
      if (hasAlreadyStreamedToolCalls) {
        skippedCount++;
        continue;
      }

      if (detection.hasToolCalls) {
        this.logger.debug(
          `Detected tool calls in message (formats: ${detection.formats.join(', ')}, node: ${nodeName}, tier: ${tier})`,
        );
      }

      // Handle text content if present
      // detection.textContent has already been filtered and cleaned
      if (detection.hasTextContent) {
        const contextAddedToMessage = await this.handleMessageContent(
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
          contextWasAdded,
          contextChanged,
          currentContext,
          previousContext,
          nodeName,
          namespace,
          detection.textContent, // Pass pre-cleaned text
        );

        // Track if context was added
        if (contextAddedToMessage) {
          contextWasAdded = true;
        }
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

        const contextAddedToToolCall = await this.handleToolCalls(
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
          contextChanged,
          currentContext,
          previousContext,
          !contextWasAdded, // isFirstMessage - only add context if not already added
        );

        // Track if context was added
        if (contextAddedToToolCall) {
          contextWasAdded = true;
        }
      }
    }

    // Log deduplication statistics
    if (skippedCount > 0 || processedCount > 0) {
      this.logger.debug(
        `Message processing summary for node ${nodeName} (tier: ${tier}): processed=${processedCount}, skipped=${skippedCount}, total=${nodeOutputWithMessagesAndPause.messages.length}`,
      );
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

    // Return whether context was added in this call
    return contextWasAdded;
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
    contextAlreadyAdded?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    nodeName?: string,
    namespace?: string[],
    cleanedText?: string, // Pre-cleaned text from detectToolCalls
  ): Promise<boolean> {
    const elapsedTime = startTime ? (Date.now() - startTime) / 1000 : undefined;
    const totalCredits =
      cumulativeCreditsUsed !== undefined
        ? cumulativeCreditsUsed + (chunkCredits || 0)
        : undefined;

    const contextMetadata = this.messageFactory.getContextMetadata(
      contextAlreadyAdded,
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
      return false; // No context added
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

    // Return whether context was added
    return contextMetadata !== undefined;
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
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    isFirstMessage?: boolean,
  ): Promise<boolean> {
    const elapsedTime = startTime ? (Date.now() - startTime) / 1000 : undefined;
    const totalCredits =
      cumulativeCreditsUsed !== undefined
        ? cumulativeCreditsUsed + (chunkCredits || 0)
        : undefined;

    // Get context metadata for the first tool call if this is the first message
    const contextMetadata =
      isFirstMessage && contextChanged && currentContext
        ? {
            contextChangeEvent: true,
            context: currentContext,
            previousContext: previousContext,
          }
        : undefined;

    for (let i = 0; i < toolCalls.length; i++) {
      const toolCall = toolCalls[i];
      // Only add context metadata to the very first tool call
      const shouldAddContext = i === 0 && contextMetadata;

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
        shouldAddContext ? contextMetadata : undefined,
      );
      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: { ...toolCallMessage, tier, agentName },
        }),
      );
      await this.persistMessage(toolCallMessage);
    }

    // Return whether context was added
    return contextMetadata !== undefined;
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
