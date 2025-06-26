import {
  Controller,
  Post,
  Body,
  UseGuards,
  Req,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CvWriterAgentService } from './cv-writer-agent.service';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { AgentResponseDto } from '../../profile-data/dto/agent-response.dto';
import { AuthenticatedRequest } from '../../auth/authenticated-request.interface';

@Controller('agent/cv-writer')
@UseGuards(AuthGuard('jwt'))
export class CvWriterAgentController {
  private readonly logger = new Logger(CvWriterAgentController.name);

  constructor(private readonly cvWriterAgentService: CvWriterAgentService) {}

  @Post('invoke')
  async invoke(
    @Req() req: AuthenticatedRequest,
    @Body() invokeDto: InvokeCvWriterAgentDto,
  ): Promise<AgentResponseDto> {
    const authUserId = req.user?.auth0_user_id;
    if (!authUserId) {
      this.logger.warn(
        'No auth0_user_id found on request in CvWriterAgentController',
      );
      throw new HttpException(
        'User not authenticated',
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.logger.log(
      `CV Writer direct invocation for user ${authUserId}, session ${invokeDto.sessionId}`,
    );
    return this.cvWriterAgentService.invoke(authUserId, invokeDto);
  }
}
