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
import { AuthenticatedRequest } from 'src/auth/authenticated-request.interface';
import { LoggerService } from 'src/logger/logger.service';

@Controller('chat')
@UseGuards(AuthGuard('jwt'))
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('chat');
  }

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

    this.logger.log(`Fetching sessions for user ${auth0_user_id}`);
    const result: Result<SessionSummaryDto[], HttpException> =
      await this.chatService.getSessionsForUser(auth0_user_id);

    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }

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

    let finalBeforeTimestamp: Date | undefined = undefined;
    if (beforeTimestamp !== undefined) {
      const parsedDate = new Date(beforeTimestamp);
      if (isNaN(parsedDate.getTime())) {
        throw new HttpException(
          'Invalid beforeTimestamp parameter: must be a valid ISO date string.',
          HttpStatus.BAD_REQUEST,
        );
      }
      finalBeforeTimestamp = parsedDate;
    }

    const result: Result<ChatHistory[], HttpException> =
      await this.chatService.getMessages(
        auth0_user_id,
        sessionId,
        finalLimit,
        finalBeforeTimestamp,
      );

    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }
}
