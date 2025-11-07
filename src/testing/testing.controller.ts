import {
  Controller,
  Post,
  Body,
  HttpException,
  HttpStatus,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ChatService } from '../chat/chat.service';
import { SeedSessionDto } from './dto/seed-session.dto';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { PrismaService } from '../database/prisma.service';
import { ChatRole } from '@prisma/client';
import { LangGraphCheckpointerService } from '../agent/services/langgraph-checkpointer.service';
import { AgentState } from '../agent/types';
import { v4 as uuidv4 } from 'uuid';

const APPROX_CHARS_PER_TOKEN = 4;
const MODEL_MAX_CONTEXT_LENGTH = 200000; // gemini-2.5-flash
const NUM_MESSAGES = 10;

@Controller('testing')
@UseGuards(AuthGuard('jwt'))
export class TestingController {
  constructor(
    private readonly configService: ConfigService,
    private readonly chatService: ChatService,
    private readonly prisma: PrismaService,
    private readonly checkpointerService: LangGraphCheckpointerService,
  ) {
    if (this.configService.get('NODE_ENV') === 'production') {
      throw new HttpException(
        'Testing endpoints are not available in production',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  @Post('seed-session')
  async seedSession(
    @Req() req: AuthenticatedRequest,
    @Body() seedSessionDto: SeedSessionDto,
  ) {
    const { targetPercentage } = seedSessionDto;
    const auth0UserId = req.user.auth0_user_id;

    const targetTokenCount =
      (targetPercentage / 100) * MODEL_MAX_CONTEXT_LENGTH;
    const targetCharCount = targetTokenCount * APPROX_CHARS_PER_TOKEN;

    const newSession = await this.prisma.chatSession.create({
      data: {
        auth0_user_id: auth0UserId,
        title: `Seeded Session @ ${targetPercentage}%`,
      },
    });

    const placeholderChunk = 'lorem ipsum dolor sit amet ';
    let fullText = '';
    while (fullText.length < targetCharCount) {
      fullText += placeholderChunk;
    }
    fullText = fullText.substring(0, targetCharCount);

    const chunkSize = Math.ceil(fullText.length / NUM_MESSAGES);

    for (let i = 0; i < NUM_MESSAGES; i++) {
      const role = i % 2 === 0 ? ChatRole.USER : ChatRole.AGENT;
      const content = fullText.substring(i * chunkSize, (i + 1) * chunkSize);

      if (content) {
        await this.chatService.addMessage({
          auth0_user_id: auth0UserId,
          session_id: newSession.id,
          role: role,
          content: content,
          agent_type:
            role === ChatRole.AGENT ? 'testing-seed-agent' : undefined,
        });
      }
    }

    // Get the formatted history to seed the agent state
    const historyResult = await this.chatService.getFormattedHistoryForAgent(
      auth0UserId,
      newSession.id,
      NUM_MESSAGES + 5, // Add a buffer
    );

    if (historyResult.success) {
      // Create a checkpoint with the seeded messages
      const checkpointer = await this.checkpointerService.getCheckpointer();
      const agentState: AgentState = {
        messages: historyResult.data,
        context: {},
        agent_outcome: undefined,
        intermediate_steps: [],
        steps: [],
        parts: [],
        current_goal: '',
        user_feedback: '',
        is_paused: false,
        agent_reasoning: '',
        // Hierarchical agent fields
        active_coordinator: undefined,
        active_specialist: undefined,
        hierarchy_history: [],
        shared_artifacts: {},
        workflow_plan: undefined,
        current_step: 0,
      };

      const checkpoint = {
        v: 1,
        id: uuidv4(),
        ts: new Date().toISOString(),
        channel_values: {
          messages: agentState.messages,
        },
        channel_versions: {
          messages: 1,
        },
        versions_seen: {
          messages: {},
        },
      };

      await checkpointer.put(
        {
          configurable: {
            thread_id: newSession.id,
          },
        },
        checkpoint,
        {
          source: 'input',
          step: 0,
          parents: {},
        }, // metadata
        checkpoint.channel_versions,
      );
    }

    return { sessionId: newSession.id };
  }
}
