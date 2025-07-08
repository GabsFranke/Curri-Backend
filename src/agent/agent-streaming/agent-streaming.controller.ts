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
  Logger,
  UseInterceptors,
  UploadedFile,
  ParseFilePipe,
  MaxFileSizeValidator,
  FileTypeValidator,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AgentStreamingService } from './agent-streaming.service';
import { AuthenticatedRequest } from 'src/auth/authenticated-request.interface';
import { Observable, map } from 'rxjs';
import { InvokeAgentDto } from '../dto/invoke-agent.dto';
import { CvWriterAgentService } from '../cv-writer-agent/cv-writer-agent.service';
import { AgentRouterService } from '../agent-router/agent-router.service';
import { ProfileImportAgentService } from '../profile-importer/profile-import-agent.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { ChatService } from 'src/chat/chat.service';
import { ChatRole } from '@prisma/client';
import { BaseMessage } from '@langchain/core/messages';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { AgentState } from '../dto/agent-state.dto';

interface StreamPayload {
  dto: InvokeAgentDto;
  file?: Express.Multer.File;
}

const streamPayloads = new Map<string, StreamPayload>();

@Controller('agent/stream')
@UseGuards(AuthGuard('jwt'))
export class AgentStreamingController {
  private readonly logger = new Logger(AgentStreamingController.name);

  constructor(
    private readonly agentStreamingService: AgentStreamingService,
    private readonly cvWriterAgentService: CvWriterAgentService,
    private readonly profileImportAgentService: ProfileImportAgentService,
    private readonly agentRouterService: AgentRouterService,
    private readonly chatService: ChatService,
    private readonly profileDataService: ProfileDataService,
  ) {}

  @Post('initiate')
  @UseInterceptors(FileInterceptor('file'))
  async initiateStream(
    @Req() req: AuthenticatedRequest,
    @Body() invokeDto: InvokeAgentDto,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 1024 * 1024 * 5 }), // 5MB
          new FileTypeValidator({ fileType: 'application/pdf' }),
        ],
        fileIsRequired: false,
      }),
    )
    file?: Express.Multer.File,
  ): Promise<{ streamId: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Manually parse context if it's a string (from multipart/form-data)
    if (invokeDto.context && typeof invokeDto.context === 'string') {
      try {
        const parsedContext = JSON.parse(invokeDto.context) as Record<
          string,
          unknown
        >;
        invokeDto.context = parsedContext;
      } catch (error) {
        this.logger.error('Failed to parse context JSON string', error);
        throw new HttpException(
          'Invalid context format',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // Persist user message to the database
    const addMessageResult = await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: invokeDto.session_id,
      role: ChatRole.USER,
      content: invokeDto.user_message,
      metadata: {
        context: invokeDto.context,
      },
    });

    if (!addMessageResult.success) {
      this.logger.error(
        `Failed to persist user message for session ${invokeDto.session_id}`,
        addMessageResult.error,
      );
      throw addMessageResult.error;
    }

    const safeAuth0UserId = auth0UserId.replace(/\|/g, '-');
    const streamId = `${safeAuth0UserId}-${Date.now()}`;
    streamPayloads.set(streamId, { dto: invokeDto, file });

    setTimeout(() => {
      streamPayloads.delete(streamId);
    }, 30000); // Reduced timeout

    this.logger.log(`Stream initiated with ID: ${streamId}`);
    return { streamId };
  }

  @Sse('connect/:streamId/:token')
  stream(
    @Req() req: AuthenticatedRequest,
    @Param('streamId') streamId: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    @Param('token') _token: string,
  ): Observable<MessageEvent> {
    return new Observable((subscriber) => {
      const processRequest = async () => {
        try {
          const auth0UserId = req.user?.auth0_user_id;
          if (!auth0UserId) {
            throw new HttpException(
              'User not authenticated',
              HttpStatus.UNAUTHORIZED,
            );
          }

          const payload = streamPayloads.get(streamId);
          if (!payload) {
            throw new HttpException(
              'Stream ID not found or expired',
              HttpStatus.NOT_FOUND,
            );
          }
          streamPayloads.delete(streamId);

          // Send connected event to client
          subscriber.next(JSON.stringify({ event: 'connected' }));

          const { dto, file } = payload;
          const { session_id, user_message, context, target_agent_id } = dto;

          const historyResult =
            await this.chatService.getFormattedHistoryForAgent(
              auth0UserId,
              session_id,
            );
          if (!historyResult.success) throw historyResult.error;
          const chatHistory: BaseMessage[] = historyResult.data;

          let agentGraph;
          let agentType: string;
          let route: string;

          const userProfile =
            await this.profileDataService.getFullUserProfile(auth0UserId);

          const agentState: AgentState = {
            input: user_message,
            messages: chatHistory,
            context: {
              ...context,
              userProfile,
            },
            agent_outcome: undefined,
            intermediate_steps: [],
            steps: [],
          };

          if (target_agent_id && target_agent_id !== 'auto') {
            route = target_agent_id;
            this.logger.log(`Routing directly to ${route}`);
          } else {
            this.logger.log(`Routing with Agent Router`);
            route = await this.agentRouterService.getRoute(agentState);
          }

          switch (route) {
            case 'cv-writer':
              agentGraph = this.cvWriterAgentService.createGraph(
                auth0UserId,
                dto,
              );
              agentType = 'CvWriterAgent';
              break;
            case 'profile-importer':
              if (!file) {
                throw new HttpException(
                  'File is required for profile importer',
                  HttpStatus.BAD_REQUEST,
                );
              }
              agentGraph = await this.profileImportAgentService.createGraph(
                auth0UserId,
                dto,
                file,
              );
              agentType = 'ProfileImportAgent';
              break;
            case 'no-match':
            default: {
              // Handle no-match: save message to DB, send to client, and close stream
              const noMatchContent =
                "Hi, how can I assist you? Please select a specialized agent or clarify your request, and I'll do my best to help.";

              await this.chatService.addMessage({
                auth0_user_id: auth0UserId,
                session_id: session_id,
                role: ChatRole.AGENT,
                content: noMatchContent,
                agent_type: 'Router',
              });

              subscriber.next(
                JSON.stringify({
                  event: 'message',
                  data: {
                    role: 'assistant',
                    content: noMatchContent,
                    metadata: { type: 'agent_response', agent_type: 'Router' },
                  },
                }),
              );
              subscriber.next(
                JSON.stringify({ event: 'end', data: { status: 'COMPLETE' } }),
              );
              subscriber.complete();
              return; // Stop further execution
            }
          }

          // We don't await this. It runs in the background and uses the subscriber.
          void this.agentStreamingService.executeAndStream(
            subscriber,
            auth0UserId,
            session_id,
            agentType,
            agentGraph,
            agentState,
          );
        } catch (error) {
          subscriber.error(error);
        }
      };

      void processRequest();

      // Cleanup on client disconnect
      return () => {
        this.logger.log(`Client disconnected from stream ${streamId}`);
      };
    }).pipe(map((data) => new MessageEvent('message', { data })));
  }
}
