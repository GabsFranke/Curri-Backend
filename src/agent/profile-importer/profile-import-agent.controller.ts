import {
  Controller,
  Post,
  UseGuards,
  Req,
  Body,
  UseInterceptors,
  UploadedFile,
  ParseFilePipe,
  MaxFileSizeValidator,
  FileTypeValidator,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { AuthenticatedRequest } from '../../auth/authenticated-request.interface';
import { AgentResponseDto } from 'src/profile-data/dto';
import { ProfileImportAgentService } from './profile-import-agent.service';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';

@ApiTags('Agents')
@ApiBearerAuth()
@Controller('agent/profile-importer')
@UseGuards(AuthGuard('jwt'))
export class ProfileImportAgentController {
  constructor(
    private readonly profileImportAgentService: ProfileImportAgentService,
  ) {}

  @Post('invoke')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({
    summary: 'Invoke the profile importer agent with a resume PDF.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Resume PDF file and agent invocation data.',
    type: InvokeProfileImporterAgentDto,
  })
  @ApiResponse({
    status: 200,
    description: 'Agent processing initiated or completed.',
    type: AgentResponseDto,
  })
  async invoke(
    @Req() req: AuthenticatedRequest,
    @Body() invokeDto: InvokeProfileImporterAgentDto,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 1024 * 1024 * 5 }), // 5MB
          new FileTypeValidator({ fileType: 'application/pdf' }),
        ],
      }),
    )
    file: Express.Multer.File,
  ): Promise<AgentResponseDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.profileImportAgentService.invoke(auth0UserId, invokeDto, file);
  }
}
