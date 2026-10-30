import {
  Controller,
  Post,
  Body,
  Sse,
  Param,
  Req,
  UseGuards,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  UseInterceptors,
  UploadedFiles,
  Query,
} from '@nestjs/common';
import { Get } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { SseAuthGuard } from 'src/auth/guards/sse-auth.guard';
import { AgentStreamingService } from './agent-streaming.service';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request.interface';
import { Observable, map } from 'rxjs';
import type { Request } from 'express';
import { InvokeAgentDto } from '../dto/invoke-agent.dto';
import { InvokeAgentContextDto } from '../dto/invoke-agent-context.dto';
import { sanitizeUserIdForStorage } from 'src/common/utils/path-sanitization.utils';
import { SupervisorAgentService } from '../hierarchical/supervisor/supervisor-agent.service';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ChatService } from 'src/chat/chat.service';
import { ChatRole, Prisma } from '@prisma/client';
import { HumanMessage } from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { AgentState } from '../types/agent-state';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { ActiveTaskInfo } from 'src/task-management/task.interface';
import { LoggerService } from 'src/logger/logger.service';
import { PrismaService } from 'src/database/prisma.service';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';
import { ContentFactory } from '../services/content-factory.service';
import {
  ActiveContext,
  hasContextChanged,
  carryJobIntoLine,
  contextFromInvoke,
} from 'src/chat/interfaces/active-context.interface';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { AgentBillingService } from '../services/agent-billing.service';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { SummarizationAgentService } from '../summarization/summarization-agent.service';
import { SummarizeSessionDto } from './dto/summarize-session.dto';
import {
  CHAT_ATTACHMENTS_PREFIX,
  MAX_FILES_PER_MESSAGE,
} from './agent-streaming.constants';
import { AgentRegistryService } from '../services/agent-registry.service';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';

@Controller('agent/tasks')
@UseGuards(AuthGuard('jwt'))
export class AgentStreamingController {
  constructor(
    private readonly logger: LoggerService,
    private readonly agentStreamingService: AgentStreamingService,
    private readonly supervisorAgentService: SupervisorAgentService,
    private readonly chatService: ChatService,
    private readonly taskManagementService: TaskManagementService,
    private readonly prisma: PrismaService,
    private readonly agentStateDebuggerService: AgentStateDebuggerService,
    private readonly contentFactory: ContentFactory,
    private readonly llmProxyService: LlmProxyService,
    private readonly pdfProcessingService: PdfProcessingService,
    private readonly agentBillingService: AgentBillingService,
    private readonly configService: ConfigService,
    private readonly summarizationAgentService: SummarizationAgentService,
    private readonly agentRegistryService: AgentRegistryService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
  ) {}

  @Post()
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'file', maxCount: 1 },
      { name: 'files', maxCount: MAX_FILES_PER_MESSAGE },
    ]),
  )
  async createTask(
    @Req() req: AuthenticatedRequest & Request,
    @Body() invokeDto: InvokeAgentDto,
    @UploadedFiles()
    uploaded?: { file?: Express.Multer.File[]; files?: Express.Multer.File[] },
  ): Promise<{ taskId: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // DEBUG: Log the raw body to see what's being sent
    const requestBody = req.body as Record<string, unknown>;
    this.logger.debug(
      `Raw request body keys: ${Object.keys(requestBody).join(', ')}`,
    );
    if (requestBody.context) {
      this.logger.debug(
        `Raw context value: ${JSON.stringify(requestBody.context)}`,
      );
      this.logger.debug(`Raw context type: ${typeof requestBody.context}`);
    }

    // DEBUG: Log what we're receiving after validation
    this.logger.debug(`Received invokeDto: ${JSON.stringify(invokeDto)}`);
    this.logger.debug(
      `Context type: ${typeof invokeDto.context}, value: ${JSON.stringify(invokeDto.context)}`,
    );

    // Manual file validation
    const files = [...(uploaded?.file ?? []), ...(uploaded?.files ?? [])];
    if (files.length > MAX_FILES_PER_MESSAGE) {
      throw new HttpException(
        `At most ${MAX_FILES_PER_MESSAGE} files are allowed per message`,
        HttpStatus.BAD_REQUEST,
      );
    }

    for (const file of files) {
      this.logger.debug(
        `Received file: ${file.originalname}, MIME type: "${file.mimetype}", Size: ${file.size} bytes`,
      );

      // Validate file size
      if (file.size > 1024 * 1024 * 5) {
        throw new HttpException(
          'File size exceeds 5MB limit',
          HttpStatus.BAD_REQUEST,
        );
      }

      // Validate file type
      const allowedMimeTypes = [
        'application/pdf',
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/gif',
        'image/webp',
      ];

      if (!allowedMimeTypes.includes(file.mimetype)) {
        this.logger.error(
          `Invalid file type: "${file.mimetype}". Allowed types: ${allowedMimeTypes.join(', ')}`,
        );
        throw new HttpException(
          `Invalid file type: ${file.mimetype}. Only PDF and image files are allowed.`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // Parse context if it's a string (from FormData)
    if (invokeDto.context && typeof invokeDto.context === 'string') {
      try {
        const parsedContext = JSON.parse(invokeDto.context) as Record<
          string,
          unknown
        >;
        // Transform plain object to InvokeAgentContextDto instance
        const contextDto = new InvokeAgentContextDto();
        Object.assign(contextDto, parsedContext);
        invokeDto.context = contextDto;
        this.logger.log(
          `Parsed context from string: ${JSON.stringify(invokeDto.context)}`,
        );
      } catch (e) {
        throw new HttpException(
          `Invalid context format, ${e}`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // A list of context items also sets the single-item fields the tools read
    if (invokeDto.context && typeof invokeDto.context === 'object') {
      const raw = invokeDto.context as Record<string, unknown>;
      if (
        raw.items !== undefined &&
        raw.items !== null &&
        !Array.isArray(raw.items)
      ) {
        throw new HttpException(
          'Invalid context format, items must be an array',
          HttpStatus.BAD_REQUEST,
        );
      }
      const context = contextFromInvoke(raw);
      invokeDto.context = context
        ? (context as unknown as Record<string, unknown>)
        : undefined;
    }

    this.logger.log(
      `Context in DTO before session handling: ${JSON.stringify(invokeDto.context)}`,
    );

    const activeTask = await this.taskManagementService.getActiveTaskForSession(
      auth0UserId,
      invokeDto.session_id,
    );

    if (activeTask && activeTask.status === 'paused') {
      await this.taskManagementService.injectUserFeedback(
        activeTask.taskId,
        invokeDto.user_message,
      );
      return { taskId: activeTask.taskId };
    }

    // Ensure a ChatSession exists for this session_id and handle context
    const existingSession = await this.prisma.chatSession.findUnique({
      where: {
        id: invokeDto.session_id,
      },
      select: {
        id: true,
        auth0_user_id: true,
        active_context: true,
        active_context_updated_at: true,
      },
    });

    // Another user's session reads as missing; its context is never read or
    // overwritten
    if (existingSession && existingSession.auth0_user_id !== auth0UserId) {
      this.logger.warn(
        `Session ${invokeDto.session_id} does not belong to user ${auth0UserId}`,
      );
      throw new HttpException('Session not found', HttpStatus.NOT_FOUND);
    }

    let contextChanged = false;
    let previousContext: ActiveContext | null = null;
    let activeContext: ActiveContext | null = null;
    let contextAlreadyAddedInSession = false;

    if (!existingSession) {
      // LangGraph loads the conversation saved under thread_id = session id.
      // Every Prisma table keyed by a session id has a foreign key to its
      // session row, but the checkpoint tables have neither that key nor an
      // owner, and outlive a deleted account's session rows. A saved
      // conversation with no session row is not the caller's.
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      const savedConversation = await checkpointer.getTuple({
        configurable: { thread_id: invokeDto.session_id },
      });
      if (savedConversation) {
        this.logger.warn(
          `Session ${invokeDto.session_id} has a saved conversation but no session row; not creating it for user ${auth0UserId}`,
        );
        throw new HttpException('Session not found', HttpStatus.NOT_FOUND);
      }

      // New session - create with active context
      this.logger.log(
        `Creating new session with context: ${JSON.stringify(invokeDto.context)}`,
      );
      await this.prisma.chatSession.create({
        data: {
          id: invokeDto.session_id,
          auth0_user_id: auth0UserId,
          active_context: invokeDto.context
            ? (invokeDto.context as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          active_context_updated_at: invokeDto.context ? new Date() : null,
        },
      });

      // First message with context is a context change event
      contextChanged = !!invokeDto.context;
      activeContext = (invokeDto.context as unknown as ActiveContext) || null;
      this.logger.log(
        `New session created. contextChanged: ${contextChanged}, activeContext: ${JSON.stringify(activeContext)}`,
      );
    } else {
      // Existing session - check if context changed
      previousContext = existingSession.active_context as ActiveContext | null;
      const incomingContext = carryJobIntoLine(
        previousContext,
        invokeDto.context as unknown as ActiveContext,
      );
      contextChanged = hasContextChanged(previousContext, incomingContext);

      // Check if context was already added in a previous message in this session
      // This prevents showing "Context Changed" on every message when context hasn't changed
      const existingContextMessage = await this.prisma.chatHistory.findFirst({
        where: {
          session_id: invokeDto.session_id,
          metadata: {
            path: ['contextChangeEvent'],
            equals: true,
          },
        },
        orderBy: {
          timestamp: 'desc',
        },
      });

      if (existingContextMessage) {
        contextAlreadyAddedInSession = true;
        this.logger.log(
          `Context already added in session at message ${existingContextMessage.id}`,
        );
      }

      if (contextChanged && incomingContext) {
        // Only update if there's new context to set (don't overwrite with null/undefined)
        await this.prisma.chatSession.update({
          where: { id: invokeDto.session_id, auth0_user_id: auth0UserId },
          data: {
            active_context: incomingContext as unknown as Prisma.InputJsonValue,
            active_context_updated_at: new Date(),
          },
        });
        activeContext = incomingContext;
      } else {
        // Use existing session context if no new context provided
        activeContext = previousContext;
      }
    }

    // Handle file uploads to storage if present
    const stored = await Promise.all(
      files.map((file) =>
        this.agentStreamingService.handleChatAttachment(
          file,
          sanitizeUserIdForStorage(auth0UserId),
          invokeDto.session_id,
        ),
      ),
    );
    const attachments = stored.filter((attachment) => attachment !== null);

    // Add user message
    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: invokeDto.session_id,
      role: ChatRole.USER,
      content: invokeDto.user_message,
      // `attachment` is the first file, kept for messages read the old way
      metadata: {
        attachment: attachments[0] ?? null,
        attachments,
      },
    });

    const task = await this.taskManagementService.createTask(
      auth0UserId,
      invokeDto as unknown as Prisma.JsonObject,
    );
    this.logger.log(`Starting agent execution for task: ${task.taskId}`);

    this.executeAgent(
      auth0UserId,
      invokeDto,
      task.taskId,
      files,
      contextChanged,
      previousContext,
      activeContext,
      contextAlreadyAddedInSession,
    ).catch((error) => {
      this.logger.error(
        `Unhandled error in executeAgent for task ${task.taskId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    });

    return { taskId: task.taskId };
  }

  @Sse(':taskId/stream/:token')
  @UseGuards(SseAuthGuard)
  stream(
    @Req() req: AuthenticatedRequest & Request,
    @Param('taskId') taskId: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    @Param('token') _token: string,
  ): Observable<MessageEvent> {
    const task = this.taskManagementService.getTask(taskId);

    req.on('close', () => {
      this.logger.log(`Client disconnected from task stream: ${taskId}`);
    });

    return task.stream.pipe(
      map((data) => new MessageEvent('message', { data })),
    );
  }

  @Post(':taskId/cancel')
  async cancelTask(
    @Param('taskId') taskId: string,
  ): Promise<{ status: string }> {
    await this.taskManagementService.cancelTask(taskId);
    return { status: 'Cancellation requested' };
  }

  private async executeAgent(
    auth0UserId: string,
    dto: InvokeAgentDto,
    taskId: string,
    files?: Express.Multer.File[],
    contextChanged?: boolean,
    previousContext?: ActiveContext | null,
    activeContext?: ActiveContext | null,
    contextAlreadyAddedInSession?: boolean,
  ) {
    const { stream: subscriber, abortController } =
      this.taskManagementService.getTask(taskId);
    const { signal } = abortController;

    try {
      await this.taskManagementService.updateTaskStatus(taskId, 'running');

      const {
        session_id,
        user_message,
        target_agent_id,
        provider: targetProvider,
        model_group: modelGroup,
      } = dto;

      // Use activeContext (from session) instead of dto.context
      // This ensures context persists across multiple turns in the conversation
      const context = activeContext || dto.context;

      // Always use supervisor (hierarchical architecture)
      const route = 'supervisor';

      // Get the model information first (needed for both content creation and billing)
      const qualityModel = this.llmProxyService.getChatModel(
        modelGroup || 'quality',
        targetProvider,
      );
      const modelName = this.extractModelName(qualityModel);
      const modelMetadata = this.llmProxyService.getModelMetadata(modelName);
      const supportsMedia = modelMetadata?.supportsMedia ?? true;

      const provider = this.llmProxyService.getProviderName(targetProvider);

      const content = await this.contentFactory.createContent(
        provider,
        route,
        user_message,
        files,
        supportsMedia,
      );

      const newUserMessage = new HumanMessage({ content });

      // Build messages array - NO SystemMessage for context
      // Context is stored in state.context and will be injected dynamically
      // by the agent node to ensure system messages are always first
      const messages: Array<HumanMessage> = [newUserMessage];

      const agentState: AgentState = {
        messages,
        context: {
          ...((context as Record<string, unknown>) || {}),
          sessionId: session_id, // CRITICAL: Add sessionId for TODO injection
          taskId, // Add taskId for abort signal access
        },
        intermediate_steps: [],
        steps: [],
        parts: [],
        is_paused: false,
        // Consolidated routing state
        routing: {
          active_agent: 'supervisor', // Default to supervisor having control
          next_agent: undefined,
          reasoning: undefined,
          context: {},
        },
        shared_artifacts: {},
        goto: undefined,
        trackedToolCalls: undefined,
        specialist_messages: [],
      };

      this.logger.log(
        `Processing message for session ${session_id}: "${user_message}"`,
      );

      // Check balance before agent invocation
      // Estimate cost based on message length (rough estimate: 1 token ≈ 4 characters)
      const estimatedTokens = Math.ceil(user_message.length / 4) + 500; // Add buffer for completion

      try {
        const estimatedCost = this.agentBillingService.estimateInvocationCost(
          modelName,
          estimatedTokens,
        );

        await this.agentBillingService.checkBalanceBeforeInvocation(
          auth0UserId,
          estimatedCost,
        );

        this.logger.log(
          `Balance check passed for user ${auth0UserId}. Estimated cost: ${estimatedCost.toNumber()} cents`,
        );
      } catch (balanceError) {
        // If insufficient funds, send error to client and fail the task
        if (balanceError instanceof InsufficientFundsException) {
          this.logger.warn(
            `Insufficient funds for user ${auth0UserId} to execute task ${taskId}`,
          );
          subscriber.next(
            JSON.stringify({
              event: 'error',
              data: {
                message:
                  'Insufficient funds to execute this request. Please add funds to your account.',
                error: 'InsufficientFunds',
                details: this.extractErrorDetails(balanceError),
              },
            }),
          );
          await this.taskManagementService.updateTaskStatus(taskId, 'failed');
          return;
        }
        // Re-throw other errors
        throw balanceError;
      }

      // Capture initial state for debugging
      this.agentStateDebuggerService.captureStateSnapshot(
        session_id,
        agentState,
        {
          taskId,
          agentType: 'initial',
          userMessage: user_message,
          targetAgentId: target_agent_id,
        },
      );
      this.agentStateDebuggerService.logStateDetails(
        session_id,
        agentState,
        'Processing New Message',
      );

      // Determine which agent to invoke
      // When target_agent_id is 'supervisor', use hierarchical routing
      // Otherwise, directly invoke the specified agent (poweruser mode)
      let agentGraph: Runnable;
      let agentType: string;

      if (target_agent_id && target_agent_id !== 'supervisor') {
        // Poweruser mode: Direct agent invocation
        const targetAgent = this.agentRegistryService.getAgent(target_agent_id);

        if (!targetAgent) {
          const availableAgents = this.agentRegistryService
            .getAllAgentIds()
            .join(', ');
          this.logger.error(
            `Invalid target_agent_id: ${target_agent_id} in session ${session_id}. Available agents: ${availableAgents}`,
          );
          throw new HttpException(
            `Invalid agent ID: "${target_agent_id}". Available agents: ${availableAgents}`,
            HttpStatus.BAD_REQUEST,
          );
        }

        this.logger.log(
          `Poweruser mode: Directly invoking ${target_agent_id} in session ${session_id}`,
        );

        try {
          // Get checkpointer for conversation persistence
          const checkpointer =
            await this.langGraphCheckpointerService.getCheckpointer();

          // Create graph with checkpointer
          // The checkpointer enables interrupt/resume for multi-turn conversations
          // via wait_for_user - the actual interrupt detection happens in AgentStreamingService
          const graph = targetAgent.createGraph(
            auth0UserId,
            session_id,
            modelGroup || 'quality',
            targetProvider,
            checkpointer,
          );

          // Handle both sync and async createGraph methods
          agentGraph = await Promise.resolve(graph);
          agentType = target_agent_id;

          this.logger.debug(
            `Direct agent graph created with checkpointing for ${target_agent_id}`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to initialize agent "${target_agent_id}" in session ${session_id}: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined,
          );

          if (
            error instanceof InternalServerErrorException &&
            error.message.includes('Checkpointer')
          ) {
            throw new HttpException(
              'Failed to initialize conversation persistence. Please try again.',
              HttpStatus.SERVICE_UNAVAILABLE,
            );
          }

          throw new HttpException(
            `Failed to initialize agent "${target_agent_id}". Please try again.`,
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
      } else {
        // Normal mode: Always use supervisor (hierarchical architecture)
        this.logger.log(`Routing to supervisor agent in session ${session_id}`);
        agentGraph = await this.supervisorAgentService.createGraph(
          auth0UserId,
          session_id,
          modelGroup || 'quality',
          targetProvider,
        );
        agentType = 'supervisor';
      }

      const maxOutputTokens = modelMetadata?.maxOutputTokens;

      await this.agentStreamingService.executeAndStream(
        subscriber,
        auth0UserId,
        session_id,
        agentType,

        agentGraph,
        agentState,
        signal,
        taskId,
        modelName,
        maxOutputTokens,
        contextChanged,
        context as unknown as Record<string, unknown>,
        previousContext as unknown as Record<string, unknown> | null,
        contextAlreadyAddedInSession,
      );

      if (!signal.aborted) {
        await this.taskManagementService.updateTaskStatus(taskId, 'completed');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        // Check abort reason
        const abortReason =
          error &&
          typeof error === 'object' &&
          'cause' in error &&
          typeof error.cause === 'string'
            ? error.cause
            : 'UNKNOWN';

        if (abortReason === 'USER_CANCELLED') {
          this.logger.log(
            `Task ${taskId} was cancelled by the user. Suppressing AbortError.`,
          );
        } else if (abortReason === 'TIMEOUT') {
          this.logger.warn(
            `Task ${taskId} was aborted due to timeout. Suppressing AbortError.`,
          );
        } else if (abortReason === 'INSUFFICIENT_FUNDS') {
          this.logger.warn(
            `Task ${taskId} was aborted due to insufficient funds. Suppressing AbortError.`,
          );
        } else {
          this.logger.warn(
            `Task ${taskId} was aborted (reason: ${abortReason}). Suppressing AbortError.`,
          );
        }
      } else {
        this.logger.error(
          `Task ${taskId} failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
          error instanceof Error ? error.stack : undefined,
        );
        await this.taskManagementService.updateTaskStatus(taskId, 'failed');
        subscriber.error(error);
      }
    } finally {
      this.taskManagementService.deleteTask(taskId);
    }
  }

  /**
   * Extract model name from LangChain BaseChatModel
   * Different providers store the model name in different properties
   */
  private extractModelName(model: unknown): string {
    // Type guard to check if object has the properties we need
    if (typeof model === 'object' && model !== null) {
      const modelObj = model as Record<string, unknown>;

      // Try common property names used by different LangChain providers
      // OpenAI, Anthropic (native), Gemini
      if (typeof modelObj.modelName === 'string' && modelObj.modelName !== '') {
        this.logger.debug(
          `Extracted model name from modelName: ${modelObj.modelName}`,
        );
        return modelObj.modelName;
      }

      // Gemini uses 'model' property
      if (typeof modelObj.model === 'string' && modelObj.model !== '') {
        this.logger.debug(`Extracted model name from model: ${modelObj.model}`);
        return modelObj.model;
      }

      // Bedrock stores model in nested properties
      // Try to access internal configuration
      if (modelObj.model && typeof modelObj.model === 'string') {
        this.logger.debug(
          `Extracted model name from nested model: ${modelObj.model}`,
        );
        return modelObj.model;
      }

      // For ChatBedrockConverse, the model is in the constructor params
      // Try to access via kwargs or other internal properties
      const kwargs = modelObj.kwargs as Record<string, unknown> | undefined;
      if (kwargs && typeof kwargs.model === 'string' && kwargs.model !== '') {
        this.logger.debug(
          `Extracted model name from kwargs.model: ${kwargs.model}`,
        );
        return kwargs.model;
      }

      // Try lc_kwargs (Langchain internal)
      const lcKwargs = modelObj.lc_kwargs as
        | Record<string, unknown>
        | undefined;
      if (
        lcKwargs &&
        typeof lcKwargs.model === 'string' &&
        lcKwargs.model !== ''
      ) {
        this.logger.debug(
          `Extracted model name from lc_kwargs.model: ${lcKwargs.model}`,
        );
        return lcKwargs.model;
      }

      // Log warning if we couldn't extract the model name
      this.logger.warn(
        `Could not extract model name from LangChain model object. Available properties: ${Object.keys(modelObj).join(', ')}`,
      );
    }

    // Use configured fallback model from llm.config.ts
    const llmConfig = this.configService.get<{
      fallbackPricing: { modelName: string };
    }>('llm');
    const fallback = llmConfig?.fallbackPricing?.modelName || 'gpt-4o';
    this.logger.warn(`Using fallback model name: ${fallback}`);
    return fallback;
  }

  /**
   * Extract error details from an error object safely
   */
  private extractErrorDetails(error: unknown): unknown {
    if (typeof error === 'object' && error !== null) {
      const errorObj = error as Record<string, unknown>;
      if (typeof errorObj.response === 'object' && errorObj.response !== null) {
        const response = errorObj.response as Record<string, unknown>;
        return response.details;
      }
    }
    return undefined;
  }

  @Get('providers')
  getAvailableProviders(): { providers: string[] } {
    const providers = this.llmProxyService.getAvailableProviders();
    return { providers };
  }

  /**
   * Get all available agents for poweruser mode
   *
   * Returns metadata for all registered agents (supervisor, coordinators, specialists)
   * to enable direct agent invocation in advanced mode.
   *
   * @returns Array of agent metadata with id, name, description, tier, domain, and icon
   */
  @Get('agents')
  getAvailableAgents() {
    const agents = this.agentRegistryService.getAllMetadata();
    return { agents };
  }

  /**
   * Summarize a chat session and create a new child session
   *
   * This endpoint triggers the summarization of a long conversation, creating a condensed
   * summary and a new child session linked to the original. The summary is stored as the
   * first SYSTEM message in the child session, allowing conversation continuity while
   * reducing context usage.
   *
   * **Process:**
   * 1. Validates user owns the session
   * 2. Checks session has sufficient messages (minimum 5)
   * 3. Estimates cost and verifies user balance
   * 4. Invokes summarization agent (uses Gemini's fast model)
   * 5. Creates child session with summary as first message
   * 6. Marks parent session as summarized
   * 7. Processes billing for token usage
   *
   * **Context Warning Integration:**
   * This endpoint is typically called when users click "Summarize" on a context warning
   * message displayed at 50%, 65%, or 80% context usage thresholds.
   *
   * @param req Authenticated request with user information
   * @param dto Request body containing session_id to summarize
   * @returns Object with newSessionId for the created child session
   *
   * @throws {HttpException} 401 - User not authenticated
   * @throws {HttpException} 404 - Session not found or doesn't belong to user
   * @throws {HttpException} 400 - Session has too few messages (< 5)
   * @throws {HttpException} 402 - Insufficient funds to perform summarization
   * @throws {HttpException} 500 - Summarization failed or internal error
   */
  @Post('summarize')
  async summarizeSession(
    @Req() req: AuthenticatedRequest,
    @Body() dto: SummarizeSessionDto,
  ): Promise<{ newSessionId: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const { session_id, active_model_id } = dto;

    this.logger.log(
      `Summarization request for session ${session_id} by user ${auth0UserId}`,
    );

    try {
      // 1. Validate session and get messages
      const messages = await this._validateSessionForSummarization(
        auth0UserId,
        session_id,
      );

      // 2. Estimate cost and check balance
      const estimatedOriginalTokens = await this._estimateAndCheckBalance(
        auth0UserId,
        session_id,
        messages,
      );

      // 3. Invoke summarization
      const { summary, tokenUsage, modelName } =
        await this._invokeSummarization(
          auth0UserId,
          session_id,
          estimatedOriginalTokens,
          active_model_id,
        );

      // 4. Verify balance for actual cost before billing
      await this._verifyBalanceForActualCost(
        auth0UserId,
        session_id,
        tokenUsage,
        modelName,
      );

      // 5. Create child session and process billing
      const newSessionId = await this._createChildSessionAndBill(
        auth0UserId,
        session_id,
        summary,
        tokenUsage,
        modelName,
      );

      return { newSessionId };
    } catch (error) {
      // Re-throw HttpExceptions as-is
      if (error instanceof HttpException) {
        throw error;
      }

      // Log and wrap unexpected errors
      this.logger.error(
        `Unexpected error during summarization of session ${session_id}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new HttpException(
        'An unexpected error occurred during summarization',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Validate that the session exists, belongs to the user, and has sufficient messages
   */
  private async _validateSessionForSummarization(
    auth0UserId: string,
    session_id: string,
  ) {
    // Verify user owns the session
    const session = await this.prisma.chatSession.findUnique({
      where: {
        id: session_id,
        auth0_user_id: auth0UserId,
      },
    });

    if (!session) {
      this.logger.warn(
        `Session ${session_id} not found or does not belong to user ${auth0UserId}`,
      );
      throw new HttpException('Session not found', HttpStatus.NOT_FOUND);
    }

    // Get messages
    const messagesResult = await this.chatService.getMessages(
      auth0UserId,
      session_id,
    );

    if (!messagesResult.success) {
      this.logger.error(
        `Failed to fetch messages for session ${session_id}: ${messagesResult.error.message}`,
      );
      throw new HttpException(
        'Failed to fetch session messages',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const messages = messagesResult.data;

    // Check if session has sufficient messages to summarize
    if (messages.length < 5) {
      this.logger.warn(
        `Session ${session_id} has insufficient messages (${messages.length}) for summarization`,
      );
      throw new HttpException(
        'Session has too few messages to summarize (minimum 5 required)',
        HttpStatus.BAD_REQUEST,
      );
    }

    return messages;
  }

  /**
   * Estimate summarization cost based on message content and check user balance
   * Returns the estimated original token count for use in summarization
   */
  private async _estimateAndCheckBalance(
    auth0UserId: string,
    session_id: string,
    messages: Array<{ content: string }>,
  ): Promise<number> {
    // Safety check: ensure messages is defined and is an array
    if (!messages || !Array.isArray(messages)) {
      this.logger.error(
        `Invalid messages parameter in _estimateAndCheckBalance: ${typeof messages}`,
      );
      throw new InternalServerErrorException(
        'Invalid messages parameter for balance estimation',
      );
    }

    // Calculate token count from message content (character-based estimation)
    const totalCharacters = messages.reduce(
      (sum, msg) => sum + (msg?.content?.length || 0),
      0,
    );
    const estimatedInputTokens = Math.ceil(totalCharacters / 4); // 1 token ≈ 4 characters
    const estimatedOutputTokens = Math.ceil(estimatedInputTokens * 0.15); // 15% compression
    const estimatedTotalTokens = estimatedInputTokens + estimatedOutputTokens;

    // Get the fast model from Gemini for summarization
    const fastModel = this.llmProxyService.getChatModel(
      'fast',
      this.llmProxyService.resolvePreferredProvider('gemini'),
    );
    const modelName = this.extractModelName(fastModel);

    const estimatedCost = this.agentBillingService.estimateInvocationCost(
      modelName,
      estimatedTotalTokens,
    );

    this.logger.debug(
      `Estimated cost for summarization using ${modelName}: ${estimatedCost.toString()} cents (${estimatedTotalTokens} tokens from ${totalCharacters} characters)`,
    );

    // Check user balance
    try {
      await this.agentBillingService.checkBalanceBeforeInvocation(
        auth0UserId,
        estimatedCost,
      );
    } catch (balanceError) {
      if (balanceError instanceof InsufficientFundsException) {
        this.logger.warn(
          `Insufficient funds for user ${auth0UserId} to summarize session ${session_id}`,
        );
        throw new HttpException(
          {
            error: 'InsufficientFunds',
            message:
              'Insufficient funds to summarize conversation. Please add funds to your account.',
            details: this.extractErrorDetails(balanceError),
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      throw balanceError;
    }

    return estimatedInputTokens;
  }

  /**
   * Invoke the summarization agent service
   */
  private async _invokeSummarization(
    auth0UserId: string,
    session_id: string,
    estimatedOriginalTokens: number,
    active_model_id?: string,
  ): Promise<{
    summary: string;
    tokenUsage: { promptTokens: number; completionTokens: number };
    modelName: string;
  }> {
    try {
      const result = await this.summarizationAgentService.summarizeSession(
        auth0UserId,
        session_id,
        estimatedOriginalTokens,
        active_model_id,
      );

      this.logger.log(
        `Summarization completed for session ${session_id}. Token usage: ${result.tokenUsage.promptTokens + result.tokenUsage.completionTokens}`,
      );

      // Get the model name for billing verification
      const fastModel = this.llmProxyService.getChatModel(
        'fast',
        this.llmProxyService.resolvePreferredProvider('gemini'),
      );
      const modelName = this.extractModelName(fastModel);

      return {
        ...result,
        modelName,
      };
    } catch (summarizationError) {
      this.logger.error(
        `Summarization failed for session ${session_id}: ${summarizationError instanceof Error ? summarizationError.message : String(summarizationError)}`,
        summarizationError instanceof Error
          ? summarizationError.stack
          : undefined,
      );
      throw new HttpException(
        {
          error: 'SummarizationFailed',
          message: 'Failed to summarize conversation. Please try again.',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Verify user has sufficient balance for actual summarization cost
   */
  private async _verifyBalanceForActualCost(
    auth0UserId: string,
    session_id: string,
    tokenUsage: { promptTokens: number; completionTokens: number },
    modelName: string,
  ): Promise<void> {
    // Calculate actual cost based on real token usage
    const actualCost = this.agentBillingService[
      'billingService'
    ].calculateCostInCents({
      model: modelName,
      promptTokens: tokenUsage.promptTokens,
      completionTokens: tokenUsage.completionTokens,
    });

    this.logger.debug(
      `Verifying balance for actual summarization cost: ${actualCost.toString()} cents (${tokenUsage.promptTokens} prompt + ${tokenUsage.completionTokens} completion tokens)`,
    );

    // Check if user has sufficient balance for actual cost
    try {
      await this.agentBillingService.checkBalanceBeforeInvocation(
        auth0UserId,
        actualCost,
      );
    } catch (balanceError) {
      if (balanceError instanceof InsufficientFundsException) {
        this.logger.warn(
          `Insufficient funds for actual summarization cost for session ${session_id}. Estimated cost was lower than actual.`,
        );
        throw new HttpException(
          {
            error: 'InsufficientFunds',
            message:
              'Insufficient funds for summarization. The actual cost exceeded the estimate. Please add funds to your account.',
            details: this.extractErrorDetails(balanceError),
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      throw balanceError;
    }
  }

  /**
   * Create child session with summary and process billing
   */
  private async _createChildSessionAndBill(
    auth0UserId: string,
    session_id: string,
    summary: string,
    tokenUsage: { promptTokens: number; completionTokens: number },
    modelName: string,
  ): Promise<string> {
    // Process billing before creating the child session
    try {
      await this.agentBillingService.processUsageBilling(
        auth0UserId,
        {
          model: modelName,
          promptTokens: tokenUsage.promptTokens,
          completionTokens: tokenUsage.completionTokens,
        },
        {
          sessionId: session_id,
          agentType: 'summarizer',
        },
      );

      this.logger.log(
        `Successfully billed user ${auth0UserId} for summarization of session ${session_id} using ${modelName}`,
      );
    } catch (billingError) {
      // If billing fails, log the error and re-throw an HttpException
      this.logger.error(
        `Failed to process billing for summarization of session ${session_id}: ${billingError instanceof Error ? billingError.message : String(billingError)}`,
        billingError instanceof Error ? billingError.stack : undefined,
      );
      // Re-throw as HttpException to ensure the client gets a proper error response
      if (billingError instanceof InsufficientFundsException) {
        throw new HttpException(
          'Insufficient funds for summarization.',
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      throw new HttpException(
        'Billing failed for summarization.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // If billing was successful, create the child session
    const childSessionResult = await this.chatService.createChildSession(
      auth0UserId,
      session_id,
      summary,
    );

    if (!childSessionResult.success) {
      this.logger.error(
        `Failed to create child session for parent ${session_id}: ${childSessionResult.error.message}`,
      );
      // Note: At this point, the user has been billed. This indicates a different kind of problem.
      // A compensation logic might be needed here in a real-world scenario.
      throw new HttpException(
        'Failed to create new session after billing.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const childSession = childSessionResult.data;

    this.logger.log(
      `Created child session ${childSession.id} for parent ${session_id}`,
    );

    return childSession.id;
  }

  /**
   * Get a signed download URL for a chat attachment
   *
   * This endpoint generates a time-limited signed URL for accessing chat attachments
   * stored in cloud storage. The URL is valid for a limited time (typically 1 hour).
   *
   * @param req Authenticated request with user information
   * @param storageKey The storage path/key of the attachment (URL-encoded)
   * @returns Object with the signed download URL
   *
   * @throws {HttpException} 401 - User not authenticated
   * @throws {HttpException} 400 - Invalid storage key
   * @throws {HttpException} 403 - User doesn't have access to this attachment
   * @throws {HttpException} 500 - Failed to generate download URL
   */
  @Get('attachments')
  async getAttachmentUrl(
    @Req() req: AuthenticatedRequest,
    @Query('key') storageKey: string,
  ): Promise<{ url: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Normalize path separators (handle both Windows \ and Unix /)
    const normalizedStorageKey = storageKey.replace(/\\/g, '/');

    // Sanitize the user ID to match what the storage service does
    const sanitizedUserId = sanitizeUserIdForStorage(auth0UserId);

    // Validate that the storage key belongs to this user
    // Storage keys are in format: chat-attachments/{sanitizedUserId}/{sessionId}/{messageId}/{filename}
    if (
      !normalizedStorageKey.startsWith(
        `${CHAT_ATTACHMENTS_PREFIX}/${sanitizedUserId}/`,
      )
    ) {
      this.logger.warn(
        `User ${auth0UserId} attempted to access attachment they don't own: ${normalizedStorageKey}`,
      );
      throw new HttpException(
        'Access denied to this attachment',
        HttpStatus.FORBIDDEN,
      );
    }

    try {
      const url =
        await this.agentStreamingService.getAttachmentDownloadUrl(
          normalizedStorageKey,
        );
      return { url };
    } catch (error) {
      this.logger.error(
        `Failed to generate download URL for ${normalizedStorageKey}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new HttpException(
        'Failed to generate download URL',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Get active task for a session (for reconnection purposes)
   *
   * This endpoint allows clients to check if there's an active task for a session
   * that they can reconnect to after a page refresh or network interruption.
   *
   * @param req Authenticated request with user information
   * @param sessionId The chat session ID to check
   * @returns Active task info if available, null otherwise
   */
  @Get('session/:sessionId/active')
  async getActiveTaskForSession(
    @Req() req: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ): Promise<ActiveTaskInfo | null> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const activeTask =
      await this.taskManagementService.getActiveTaskInfoForSession(
        auth0UserId,
        sessionId,
      );

    return activeTask;
  }

  /**
   * Get task status with reconnection info
   *
   * This endpoint allows clients to check the status of a specific task
   * and whether they can reconnect to it.
   *
   * @param req Authenticated request with user information
   * @param taskId The task ID to check
   * @returns Task status and reconnection info
   */
  @Get(':taskId/status')
  async getTaskStatus(
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
  ): Promise<{
    status: string;
    canReconnect: boolean;
    sessionId?: string;
  }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const taskInfo = await this.taskManagementService.getTaskStatusWithInfo(
      taskId,
      auth0UserId,
    );

    if (!taskInfo) {
      throw new HttpException('Task not found', HttpStatus.NOT_FOUND);
    }

    return taskInfo;
  }
}
