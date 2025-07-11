import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TemplatesService } from './templates.service';
import { DetailedTemplateDto } from './dto/template.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('Templates')
@ApiBearerAuth() // If authentication is required
@UseGuards(AuthGuard('jwt')) // If authentication is required
@Controller('templates')
export class TemplatesController {
  constructor(
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
  }

  @Get(':templateId')
  @ApiOperation({ summary: 'Get a single CV template by its ID' })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns the template details.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized if JWT token is missing or invalid.',
  })
  @ApiResponse({ status: 404, description: 'Template not found.' })
  async getTemplateById(
    @Param('templateId', ParseUUIDPipe) templateId: string,
  ): Promise<DetailedTemplateDto> {
    this.logger.log(`Request to get template by ID: ${templateId}`);
    return this.templatesService.getTemplateById(templateId);
  }
}
