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
  UseInterceptors,
  UploadedFile,
  ParseFilePipe,
  MaxFileSizeValidator,
  FileTypeValidator,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SseAuthGuard } from 'src/auth/guards/sse-auth.guard';
import { AgentStreamingService } from './agent-streaming.service';
import { AuthenticatedRequest } from 'src/auth/authenticated-request.interface';
import { Observable, map } from 'rxjs';
import { Request } from 'express';
import { InvokeAgentDto } from '../dto/invoke-agent.dto';
import { CvWriterAgentService } from '../cv-writer/cv-writer-agent.service';
import { AgentRouterService } from '../agent-router/agent-router.service';
import { ProfileImportAgentService } from '../profile-importer/profile-import-agent.service';
import { ProfileBuilderAgentService } from '../profile-builder/profile-builder-agent.service';
import { TemplateDesignerAgentService } from '../template-designer/template-designer-agent.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { ChatService } from 'src/chat/chat.service';
import { ChatRole, Prisma } from '@prisma/client';
import { HumanMessage } from '@langchain/core/messages';
import { AgentState } from '../types/agent-state';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { LoggerService } from 'src/logger/logger.service';
import { PrismaService } from 'src/database/prisma.service';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';
import { ContentFactory } from '../services/content-factory.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';

@Controller('agent/tasks')
@UseGuards(AuthGuard('jwt'))
export class AgentStreamingController {
  constructor(
    private readonly logger: LoggerService,
    private readonly agentStreamingService: AgentStreamingService,
    private readonly CvWriterAgentService: CvWriterAgentService,
    private readonly profileImportAgentService: ProfileImportAgentService,
    private readonly profileBuilderAgentService: ProfileBuilderAgentService,
    private readonly templateDesignerAgentService: TemplateDesignerAgentService,
    private readonly agentRouterService: AgentRouterService,
    private readonly chatService: ChatService,
    private readonly taskManagementService: TaskManagementService,
    private readonly prisma: PrismaService,
    private readonly agentStateDebuggerService: AgentStateDebuggerService,
    private readonly contentFactory: ContentFactory,
    private readonly llmProxyService: LlmProxyService,
    private readonly pdfProcessingService: PdfProcessingService,
  ) {
    this.logger.setPath('agent/agent-streaming');
  }

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  async createTask(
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
  ): Promise<{ taskId: string }> {
    const auth0UserId = req.user?.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (invokeDto.context && typeof invokeDto.context === 'string') {
      try {
        invokeDto.context = JSON.parse(invokeDto.context) as Record<
          string,
          unknown
        >;
      } catch (e) {
        throw new HttpException(
          `Invalid context format, ${e}`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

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

    // Ensure a ChatSession exists for this session_id
    const existingSession = await this.prisma.chatSession.findUnique({
      where: {
        id: invokeDto.session_id,
      },
    });

    if (!existingSession) {
      await this.prisma.chatSession.create({
        data: {
          id: invokeDto.session_id,
          auth0_user_id: auth0UserId,
        },
      });
    }

    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: invokeDto.session_id,
      role: ChatRole.USER,
      content: invokeDto.user_message,
      metadata: { context: invokeDto.context },
    });

    const task = await this.taskManagementService.createTask(
      auth0UserId,
      invokeDto as unknown as Prisma.JsonObject,
    );
    this.logger.log(`Starting agent execution for task: ${task.taskId}`);

    this.executeAgent(auth0UserId, invokeDto, task.taskId, file).catch(
      (error) => {
        this.logger.error(
          `Unhandled error in executeAgent for task ${task.taskId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
          error instanceof Error ? error.stack : undefined,
        );
      },
    );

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
    file?: Express.Multer.File,
  ) {
    const { stream: subscriber, abortController } =
      this.taskManagementService.getTask(taskId);
    const { signal } = abortController;

    try {
      await this.taskManagementService.updateTaskStatus(taskId, 'running');

      const { session_id, user_message, context, target_agent_id } = dto;

      let agentGraph;
      let agentType: string;
      let route: string;

      // Determine the route first
      if (target_agent_id && target_agent_id !== 'auto') {
        route = target_agent_id;
      } else {
        // Temporarily create a simple message to determine the route
        const tempMessage = new HumanMessage({ content: user_message });
        route = await this.agentRouterService.getRoute([tempMessage]);
      }

      const provider = this.llmProxyService.getProviderName();
      const content = await this.contentFactory.createContent(
        provider,
        route,
        user_message,
        file,
      );

      const newUserMessage = new HumanMessage({ content });
      const agentState: AgentState = {
        messages: [newUserMessage],
        context: { ...context },
        agent_outcome: undefined,
        intermediate_steps: [],
        steps: [],
        parts: [],
        current_goal: '',
        user_feedback: '',
        is_paused: false,
        agent_reasoning: '',
      };

      this.logger.log(
        `Processing message for session ${session_id}: "${user_message}"`,
      );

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

      switch (route) {
        case 'cv-writer':
          agentGraph = await this.CvWriterAgentService.createGraph(
            auth0UserId,
            dto,
          );
          agentType = 'cv-writer';
          break;
        case 'profile-importer':
          agentGraph = await this.profileImportAgentService.createGraph(
            auth0UserId,
            dto,
          );
          agentType = 'profile-importer';
          break;
        case 'profile-builder':
          agentGraph = await this.profileBuilderAgentService.createGraph(
            auth0UserId,
            dto,
          );
          agentType = 'profile-builder';
          break;
        case 'template-designer':
          agentGraph = await this.templateDesignerAgentService.createGraph(
            auth0UserId,
            dto,
          );
          agentType = 'template-designer';
          break;
        default: {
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
          await this.taskManagementService.updateTaskStatus(
            taskId,
            'completed',
          );
          return;
        }
      }

      await this.agentStreamingService.executeAndStream(
        subscriber,
        auth0UserId,
        session_id,
        agentType,
        agentGraph,
        agentState,
        signal,
        taskId,
      );

      if (!signal.aborted) {
        await this.taskManagementService.updateTaskStatus(taskId, 'completed');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        this.logger.log(
          `Task ${taskId} was cancelled by the user. Supressing AbortError.`,
        );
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
}
