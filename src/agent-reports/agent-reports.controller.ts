import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiAcceptedResponse,
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { AgentReportKeyGuard } from './agent-report-key.guard';
import { AgentReportsService } from './agent-reports.service';
import {
  AGENT_REPORT_MAX_IMAGE_BYTES,
  AGENT_REPORT_MAX_IMAGES,
  AGENT_REPORT_RATE_LIMIT,
  AGENT_REPORT_RATE_TTL_MS,
  AgentReportDto,
  type SentAgentReport,
} from './dto/agent-report.dto';

/**
 * `POST /agent-reports`: a scheduled agent's report, emailed to the owner.
 * `@Public()` as the blog's write routes: no user login is asked for, and
 * `AgentReportKeyGuard` alone protects it.
 */
@ApiTags('Agent reports')
@Public()
@Controller('agent-reports')
export class AgentReportsController {
  constructor(private readonly agentReportsService: AgentReportsService) {}

  /**
   * Multipart: the `subject` and `markdown` fields and one `images` part per
   * image. No multer storage is set, so files stay in memory (`file.buffer`).
   * A file over the size limit gets multer's 413.
   */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({
    long: { limit: AGENT_REPORT_RATE_LIMIT, ttl: AGENT_REPORT_RATE_TTL_MS },
  })
  @UseGuards(AgentReportKeyGuard)
  @UseInterceptors(
    FilesInterceptor('images', AGENT_REPORT_MAX_IMAGES, {
      limits: { fileSize: AGENT_REPORT_MAX_IMAGE_BYTES },
    }),
  )
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Email an agent report with images to BLOG_REPORT_EMAIL',
  })
  @ApiAcceptedResponse({ description: '{ sent: true, previewUrl? }' })
  @ApiBadRequestResponse({ description: 'Invalid fields or images' })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiServiceUnavailableResponse({ description: 'BLOG_REPORT_EMAIL is unset' })
  @ApiBadGatewayResponse({ description: 'The email could not be sent' })
  send(
    @Body() body: AgentReportDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<SentAgentReport> {
    return this.agentReportsService.send(
      body.subject,
      body.markdown,
      files ?? [],
    );
  }
}
