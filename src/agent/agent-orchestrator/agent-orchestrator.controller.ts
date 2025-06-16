import { Controller, Post, Body, UseGuards, Req } from '@nestjs/common';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { InvokeAgentDto } from './dto/invoke-agent.dto';
import { AgentResponseDto } from '../../profile-data/dto/agent-response.dto';
import { AuthenticatedRequest } from '../../auth/authenticated-request.interface';
import { AuthGuard } from '@nestjs/passport';

@Controller('agent/agent-orchestrator') // General agent endpoint
export class AgentOrchestratorController {
  constructor(
    private readonly agentOrchestratorService: AgentOrchestratorService,
  ) {}

  @Post('invoke') // Main invocation endpoint for the orchestrator
  @UseGuards(AuthGuard('jwt'))
  async invoke(
    @Req() req: AuthenticatedRequest,
    @Body() invokeDto: InvokeAgentDto,
  ): Promise<AgentResponseDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.agentOrchestratorService.invoke(auth0UserId, invokeDto);
  }
}
