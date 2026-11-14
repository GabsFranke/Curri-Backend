import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  Req,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ChatService } from './chat.service';
import { SessionSummaryDto } from './dto/session-summary.dto';
import { ChatHistory } from '@prisma/client';
import { Result } from '../common/types/result.type';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request.interface';
import { LoggerService } from 'src/logger/logger.service';
import { TodoService } from 'src/task-management/services/todo.service';
import { PrismaService } from 'src/database/prisma.service';

@Controller('chat')
@UseGuards(AuthGuard('jwt'))
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly todoService: TodoService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  @Get('sessions')
  async getUserSessions(
    @Req() req: AuthenticatedRequest,
  ): Promise<SessionSummaryDto[]> {
    const auth0_user_id = req.user?.auth0_user_id;
    if (!auth0_user_id) {
      this.logger.warn('No auth0_user_id found on request in getUserSessions');
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.logger.log(`Fetching sessions`);
    const result: Result<SessionSummaryDto[], HttpException> =
      await this.chatService.getSessionsForUser(auth0_user_id);

    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }

  /**
   * Get messages for a chat session, including parent session messages if applicable
   *
   * This endpoint retrieves all messages for a given session. If the session is a child
   * session (created from summarization), it automatically includes messages from the
   * parent session, providing a complete conversation view across summarization boundaries.
   *
   * **Message Order:**
   * - Parent session messages (if exists) in chronological order
   * - Current session messages in chronological order
   * - The first message in a child session is typically a SYSTEM message containing the summary
   *
   * **Note:** The beforeTimestamp parameter is not supported when retrieving messages with
   * parent sessions, as it would break the chronological ordering across session boundaries.
   *
   * @param req Authenticated request with user information
   * @param sessionId Session ID to retrieve messages for
   * @param limit Optional limit on total messages returned (applied after combining parent and child)
   * @param beforeTimestamp Not supported with parent session retrieval (will be ignored with warning)
   * @returns Array of chat messages in chronological order
   *
   * @throws {HttpException} 401 - User not authenticated
   * @throws {HttpException} 400 - Invalid limit parameter
   * @throws {HttpException} 500 - Failed to retrieve messages
   */
  @Get('sessions/:sessionId')
  async getSessionMessages(
    @Req() req: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Query('limit') limit?: string,
    @Query('beforeTimestamp') beforeTimestamp?: string,
  ): Promise<ChatHistory[]> {
    const auth0_user_id = req.user?.auth0_user_id;
    if (!auth0_user_id) {
      this.logger.warn(
        'No auth0_user_id found on request in getSessionMessages',
      );
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.logger.log(
      `Fetching messages for session ${sessionId}, user ${auth0_user_id}`,
    );

    let finalLimit: number | undefined = undefined;
    if (limit !== undefined) {
      const parsedNum = parseInt(limit, 10);
      if (isNaN(parsedNum) || parsedNum <= 0) {
        throw new HttpException(
          'Invalid limit parameter: must be a positive number.',
          HttpStatus.BAD_REQUEST,
        );
      }
      finalLimit = parsedNum;
    }

    // Note: beforeTimestamp is not supported with getMessagesWithParent
    // as it retrieves messages from both parent and child sessions
    if (beforeTimestamp !== undefined) {
      this.logger.warn(
        'beforeTimestamp parameter is not supported when retrieving messages with parent session',
      );
    }

    // Use getMessagesWithParent to retrieve combined message list with session metadata
    const result: Result<ChatHistory[], HttpException> =
      await this.chatService.getMessagesWithParent(
        auth0_user_id,
        sessionId,
        finalLimit,
      );

    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }

  /**
   * Get the most recent (leaf) session ID in a session hierarchy
   *
   * This endpoint traverses the parent-child session chain to find the most recent active
   * session. This is used when opening a chat from history to ensure the user continues
   * in the correct session, especially after one or more summarizations.
   *
   * **Use Case:**
   * When a user selects a chat from their history, the frontend calls this endpoint to
   * determine which session ID to use. If the selected session has been summarized, this
   * returns the child session ID. If it has been summarized multiple times, it returns
   * the most recent descendant.
   *
   * **Session Hierarchy Traversal:**
   * - Starts with the provided sessionId
   * - Recursively checks for child sessions
   * - Returns the leaf (most recent) session in the chain
   * - If no children exist, returns the original sessionId
   *
   * @param req Authenticated request with user information
   * @param sessionId Starting session ID (may be parent, child, or standalone)
   * @returns Object containing the most recent sessionId in the hierarchy
   *
   * @throws {HttpException} 401 - User not authenticated
   * @throws {HttpException} 500 - Failed to retrieve session information
   */
  @Get('sessions/:sessionId/latest')
  async getMostRecentSessionId(
    @Req() req: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ): Promise<{ sessionId: string }> {
    const auth0_user_id = req.user?.auth0_user_id;
    if (!auth0_user_id) {
      this.logger.warn(
        'No auth0_user_id found on request in getMostRecentSessionId',
      );
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.logger.log(
      `Fetching most recent session ID for session ${sessionId}, user ${auth0_user_id}`,
    );

    const result: Result<string, HttpException> =
      await this.chatService.getMostRecentSessionId(auth0_user_id, sessionId);

    if (!result.success) {
      throw result.error;
    }

    return { sessionId: result.data };
  }

  /**
   * Get todos for a chat session
   *
   * This endpoint retrieves all todos associated with a specific chat session.
   * Todos are hierarchical tasks created and managed by AI agents during conversations.
   *
   * **Use Case:**
   * - Frontend can fetch current todo state on mount or refresh
   * - Provides fallback when SSE updates are missed
   * - Allows reconciliation of todo state after reconnection
   *
   * @param req Authenticated request with user information
   * @param sessionId Session ID to retrieve todos for
   * @returns Array of todos in hierarchical order
   *
   * @throws {HttpException} 401 - User not authenticated
   * @throws {HttpException} 404 - Session missing or owned by another user
   * @throws {HttpException} 500 - Failed to retrieve todos
   */
  @Get('sessions/:sessionId/todos')
  async getSessionTodos(
    @Req() req: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ): Promise<
    {
      id: string;
      content: string;
      status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
      owner: string | null;
      details: string | null;
    }[]
  > {
    const auth0_user_id = req.user?.auth0_user_id;
    if (!auth0_user_id) {
      this.logger.warn('No auth0_user_id found on request in getSessionTodos');
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.logger.log(
      `Fetching todos for session ${sessionId}, user ${auth0_user_id}`,
    );

    // Another user's session reads as missing
    const session = await this.prisma.chatSession.findUnique({
      where: { id: sessionId, auth0_user_id },
      select: { id: true },
    });
    if (!session) {
      throw new HttpException(
        { message: 'Session not found', code: 'SESSION_NOT_FOUND' },
        HttpStatus.NOT_FOUND,
      );
    }

    try {
      const todos = await this.todoService.getTodos(sessionId);

      // Map to frontend-friendly format
      return todos.map((todo) => ({
        id: todo.todo_id,
        content: todo.content,
        status: todo.status.toLowerCase() as
          'pending' | 'in_progress' | 'completed' | 'cancelled',
        owner: todo.owner ?? null,
        details: todo.details,
      }));
    } catch (error) {
      this.logger.error(
        `Failed to fetch todos for session ${sessionId}:`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new HttpException(
        'Failed to retrieve todos',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
