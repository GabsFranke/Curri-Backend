import {
  Controller,
  Post,
  Body,
  UploadedFile,
  UseInterceptors,
  Req,
  UseGuards,
  ParseFilePipe,
  MaxFileSizeValidator,
  FileTypeValidator,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiBody, ApiTags, ApiResponse } from '@nestjs/swagger';
import { ProfileImportAgentService } from './profile-import-agent.service';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import { AgentResponseDto } from '../../profile-data/dto/agent-response.dto';
import { AuthGuard } from '@nestjs/passport';
import { AuthenticatedRequest } from '../../auth/authenticated-request.interface';

@ApiTags('Agent - Profile Importer')
@Controller('agent/profile-importer')
@UseGuards(AuthGuard('jwt'))
export class ProfileImportAgentController {
  constructor(
    private readonly profileImportAgentService: ProfileImportAgentService,
  ) {}

  @Post('invoke')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'Invoke Profile Importer Agent with PDF file and parameters. The DTO fields should be sent as form parts alongside the file.',
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'The PDF file to import.',
        },
        sessionId: {
          type: 'string',
          description: 'Existing chat session ID.',
        },
        userMessage: {
          type: 'string',
          description: 'Initial user message.',
        },
        selectedModelGroup: {
          type: 'string',
          enum: ['fast', 'quality'],
          description: 'Selected model group.',
        },
        context: {
          type: 'object',
          description: 'UI-derived context.',
        },
      },
      required: ['file', 'selectedModelGroup'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Agent processing initiated or completed.',
    type: AgentResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad Request - e.g., file missing or invalid DTO fields.',
  })
  async invoke(
    @Req() req: AuthenticatedRequest,
    @Body() invokeDto: InvokeProfileImporterAgentDto,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 2 * 1024 * 1024 }), // 2MB
          new FileTypeValidator({ fileType: 'application/pdf' }),
        ],
        exceptionFactory: (error) => {
          throw new HttpException(
            `File validation failed: ${error}`,
            HttpStatus.BAD_REQUEST,
          );
        },
      }),
    )
    file: Express.Multer.File,
  ): Promise<AgentResponseDto> {
    const auth0UserId = req.user.auth0_user_id;
    if (!auth0UserId) {
      throw new HttpException('User not found', HttpStatus.UNAUTHORIZED);
    }
    return this.profileImportAgentService.invoke(invokeDto, auth0UserId, file);
  }
}
