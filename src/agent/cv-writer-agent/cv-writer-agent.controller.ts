import { Controller, Post, Body, UseGuards, Req } from '@nestjs/common';
import { CvWriterAgentService } from './cv-writer-agent.service';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { AgentResponseDto } from '../../profile-data/dto/agent-response.dto';
import { AuthenticatedRequest } from '../../auth/authenticated-request.interface';
import { AuthGuard } from '@nestjs/passport'; // Assuming JWT guard

@Controller('agent/cv-writer')
export class CvWriterAgentController {
  constructor(private readonly cvWriterAgentService: CvWriterAgentService) {}

  @Post('invoke')
  @UseGuards(AuthGuard('jwt')) // Protect this endpoint
  async invoke(
    @Req() req: AuthenticatedRequest,
    @Body() invokeDto: InvokeCvWriterAgentDto,
  ): Promise<AgentResponseDto> {
    const auth0UserId = req.user.auth0_user_id; // Corrected: Use auth0_user_id from AppUser
    return this.cvWriterAgentService.invoke(auth0UserId, invokeDto);
  }
}
