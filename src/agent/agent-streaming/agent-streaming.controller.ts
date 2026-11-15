import {
  Controller,
  Post,
  Body,
  Param,
  Req,
  UseGuards,
  HttpException,
  HttpStatus,
  UseInterceptors,
  UploadedFiles,
  Query,
} from '@nestjs/common';
import { Get } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { AgentStreamingService } from './agent-streaming.service';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request.interface';
import type { Request } from 'express';
import { InvokeAgentDto } from '../dto/invoke-agent.dto';
import { InvokeAgentContextDto } from '../dto/invoke-agent-context.dto';
import { sanitizeUserIdForStorage } from 'src/common/utils/path-sanitization.utils';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ChatService } from 'src/chat/chat.service';
import { ChatRole, Prisma } from '@prisma/client';
import { HumanMessage } from '@langchain/core/messages';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { ActiveTaskInfo } from 'src/task-management/task.interface';
import { LoggerService } from 'src/logger/logger.service';
import { PrismaService } from 'src/database/prisma.service';
import { ContentFactory } from '../services/content-factory.service';
import {
  ActiveContext,
  hasContextChanged,
  carryJobIntoLine,
  contextFromInvoke,
  isActiveContextEmpty,
  mergeActiveContexts,
} from 'src/chat/interfaces/active-context.interface';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { AgentBillingService } from '../services/agent-billing.service';
import { InsufficientFundsException } from 'src/billing/billing.service';
import {
  CHAT_ATTACHMENTS_PREFIX,
  CHAT_FIELD_MAX_BYTES,
  CHAT_FILE_MAX_BYTES,
  MAX_FILES_PER_MESSAGE,
} from './agent-streaming.constants';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';

@Controller('agent/tasks')
@UseGuards(AuthGuard('jwt'))
export class AgentStreamingController {
  constructor(
    private readonly logger: LoggerService,
    private readonly agentStreamingService: AgentStreamingService,
    private readonly chatService: ChatService,
    private readonly taskManagementService: TaskManagementService,
    private readonly prisma: PrismaService,
    private readonly contentFactory: ContentFactory,
    private readonly llmProxyService: LlmProxyService,
    private readonly agentBillingService: AgentBillingService,
    private readonly configService: ConfigService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
  ) {}

  @Post()
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'file', maxCount: 1 },
        { name: 'files', maxCount: MAX_FILES_PER_MESSAGE },
      ],
      {
        limits: {
          fileSize: CHAT_FILE_MAX_BYTES,
          files: MAX_FILES_PER_MESSAGE,
          fieldSize: CHAT_FIELD_MAX_BYTES,
        },
      },
    ),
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

    // Manual file validation
    const files = [...(uploaded?.file ?? []), ...(uploaded?.files ?? [])];
    if (files.length > MAX_FILES_PER_MESSAGE) {
      throw new HttpException(
        {
          message: `At most ${MAX_FILES_PER_MESSAGE} files are allowed per message`,
          code: 'TOO_MANY_FILES',
          params: { max: MAX_FILES_PER_MESSAGE },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    for (const file of files) {
      this.logger.debug(
        `Received file: ${file.originalname}, MIME type: "${file.mimetype}", Size: ${file.size} bytes`,
      );

      // Validate file size
      if (file.size > CHAT_FILE_MAX_BYTES) {
        throw new HttpException(
          { message: 'File size exceeds 5MB limit', code: 'FILE_TOO_LARGE' },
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
          {
            message: `Invalid file type: ${file.mimetype}. Only PDF and image files are allowed.`,
            code: 'INVALID_FILE_TYPE',
            params: { mimetype: file.mimetype },
          },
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
      throw new HttpException(
        { message: 'Session not found', code: 'SESSION_NOT_FOUND' },
        HttpStatus.NOT_FOUND,
      );
    }

    let contextChanged: boolean;
    let previousContext: ActiveContext | null = null;
    let activeContext: ActiveContext | null;
    let contextAlreadyAddedInSession = false;
    let contextToSave: ActiveContext | null = null;

    if (!existingSession) {
      // LangGraph loads the conversation saved under thread_id = curri:<session id>.
      // Every Prisma table keyed by a session id has a foreign key to its
      // session row, but the checkpoint tables have neither that key nor an
      // owner, and outlive a deleted account's session rows. A saved
      // conversation with no session row is not the caller's.
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      const savedConversation = await checkpointer.getTuple({
        configurable: { thread_id: `curri:${invokeDto.session_id}` },
      });
      if (savedConversation) {
        this.logger.warn(
          `Session ${invokeDto.session_id} has a saved conversation but no session row; not creating it for user ${auth0UserId}`,
        );
        throw new HttpException(
          { message: 'Session not found', code: 'SESSION_NOT_FOUND' },
          HttpStatus.NOT_FOUND,
        );
      }

      // New session - create with active context
      this.logger.log(
        `Creating new session ${invokeDto.session_id}, with context: ${!!invokeDto.context}`,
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
        `New session created. contextChanged: ${contextChanged}, has active context: ${!!activeContext}`,
      );
    } else {
      // Existing session - check if context changed
      previousContext = existingSession.active_context as ActiveContext | null;
      const carriedContext = carryJobIntoLine(
        previousContext,
        invokeDto.context as unknown as ActiveContext,
      );
      // What the message brings joins the chat's context, it does not replace
      // it: a follow-up that adds a job chip keeps the CV the chat is about
      const incomingContext =
        carriedContext && !isActiveContextEmpty(previousContext)
          ? mergeActiveContexts(previousContext, carriedContext)
          : carriedContext;
      contextChanged = hasContextChanged(previousContext, incomingContext);

      // Check if context was already added in a previous message in this session
      // This prevents showing "Context Changed" on every message when context hasn't changed
      // Only these roles carry the flag. The role test is written first so
      // the rows of the other roles are not parsed for their metadata.
      const existingContextMessage = await this.prisma.chatHistory.findFirst({
        where: {
          session_id: invokeDto.session_id,
          role: {
            in: [ChatRole.AGENT, ChatRole.TOOL_CALL, ChatRole.SYSTEM],
          },
          metadata: {
            path: ['contextChangeEvent'],
            equals: true,
          },
        },
        select: { id: true },
      });

      if (existingContextMessage) {
        contextAlreadyAddedInSession = true;
        this.logger.log(
          `Context already added in session at message ${existingContextMessage.id}`,
        );
      }

      if (contextChanged && incomingContext) {
        // Only update if there's new context to set (don't overwrite with null/undefined).
        // Saved after the task row exists, so a refused request changes nothing.
        contextToSave = incomingContext;
        activeContext = incomingContext;
      } else {
        // Use existing session context if no new context provided
        activeContext = previousContext;
      }
    }

    // The row first: it refuses a second run on this chat, and a refused
    // request must save no message
    const task = await this.taskManagementService.createTask(
      auth0UserId,
      invokeDto as unknown as Prisma.JsonObject,
    );
    try {
      if (contextToSave) {
        await this.prisma.chatSession.update({
          where: { id: invokeDto.session_id, auth0_user_id: auth0UserId },
          data: {
            active_context: contextToSave as unknown as Prisma.InputJsonValue,
            active_context_updated_at: new Date(),
          },
        });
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
    } catch (error) {
      // No run will start, and the chat must not stay blocked by this row
      await this.taskManagementService
        .updateTaskStatus(task.taskId, 'failed')
        .catch((statusError: unknown) =>
          this.logger.error(
            `Could not mark task ${task.taskId} failed: ${
              statusError instanceof Error
                ? statusError.message
                : String(statusError)
            }`,
          ),
        );
      this.taskManagementService.deleteTask(task.taskId);
      throw error;
    }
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

  @Post(':taskId/cancel')
  async cancelTask(
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
  ): Promise<{ status: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }
    await this.taskManagementService.cancelTask(taskId, auth0UserId);
    return { status: 'Cancellation requested' };
  }

  /**
   * `EventSource` cannot send the login token, so the stream route takes this
   * short-lived ticket in its URL instead (see AgentStreamController).
   */
  @Post(':taskId/stream-ticket')
  async issueStreamTicket(
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
  ): Promise<{ ticket: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const ticket = await this.taskManagementService.issueStreamTicket(
      taskId,
      auth0UserId,
    );
    return { ticket };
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
    let started = false;

    try {
      await this.taskManagementService.updateTaskStatus(taskId, 'running');

      const {
        session_id,
        user_message,
        provider: targetProvider,
        model_group: modelGroup,
      } = dto;

      // Use activeContext (from session) instead of dto.context
      // This ensures context persists across multiple turns in the conversation
      const context = activeContext || dto.context;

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
        user_message,
        files,
        supportsMedia,
      );

      const newUserMessage = new HumanMessage({ content });

      // Build messages array - NO SystemMessage for context
      // Context is stored in state.context and will be injected dynamically
      // by the agent node to ensure system messages are always first
      const messages: Array<HumanMessage> = [newUserMessage];

      // Curri reads the context from the runtime context, not from the state
      const agentState = {
        messages,
        context: {
          ...((context as Record<string, unknown>) || {}),
          sessionId: session_id,
          taskId,
        },
      };

      this.logger.log(
        `Processing message for session ${session_id}: ${user_message.length} characters`,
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

      const maxOutputTokens = modelMetadata?.maxOutputTokens;

      started = true;
      await this.agentStreamingService.executeAndStream(
        subscriber,
        auth0UserId,
        session_id,
        agentState,
        signal,
        taskId,
        modelGroup || 'quality',
        targetProvider,
        modelName,
        maxOutputTokens,
        contextChanged,
        context as unknown as Record<string, unknown>,
        previousContext as unknown as Record<string, unknown> | null,
        contextAlreadyAddedInSession,
        dto.thinking_level,
      );

      if (!signal.aborted) {
        await this.taskManagementService.updateTaskStatus(taskId, 'completed');
      } else if (signal.reason === 'INSUFFICIENT_FUNDS') {
        // The run stopped itself: end the row now instead of leaving it
        // "running" until its lease lapses, which blocks the chat's next message
        await this.taskManagementService.updateTaskStatus(taskId, 'failed');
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
      if (started) {
        // Not awaited: the pruning never delays or fails the end of the run.
        // A new run can start once the status above ended the task (a cancel
        // ends it earlier). The pruning keeps the newest checkpoint, and a
        // step saves its checkpoint with its blobs in one transaction, so it
        // does not cut a new run's step in half.
        const threadId = `curri:${dto.session_id}`;
        this.langGraphCheckpointerService
          .pruneThread(threadId)
          .catch((error: unknown) => {
            this.logger.error(
              `Could not prune the checkpoints of thread ${threadId}: ${getErrorMessage(error)}`,
            );
          });
      }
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
        Record<string, unknown> | undefined;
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

    if (typeof storageKey !== 'string' || !storageKey) {
      throw new HttpException('key is required', HttpStatus.BAD_REQUEST);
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
        {
          message: 'Access denied to this attachment',
          code: 'ATTACHMENT_ACCESS_DENIED',
        },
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
      throw new HttpException(
        { message: 'Task not found', code: 'TASK_NOT_FOUND' },
        HttpStatus.NOT_FOUND,
      );
    }

    return taskInfo;
  }
}
