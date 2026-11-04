import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TemplatesService } from './templates.service';
import { TemplateStyleDto } from './dto/template.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('Template Styles')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('template-styles')
export class TemplateStylesController {
  constructor(
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get all template styles' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns list of all template styles.',
    type: [TemplateStyleDto],
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async getTemplateStyles(): Promise<TemplateStyleDto[]> {
    this.logger.log('Request to get all template styles');
    return this.templatesService.getTemplateStyles();
  }

  @Get(':styleId')
  @ApiOperation({ summary: 'Get a single template style by ID' })
  @ApiParam({
    name: 'styleId',
    description: 'Unique identifier of the style (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns the style details.',
    type: TemplateStyleDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Style not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async getTemplateStyleById(
    @Param('styleId', ParseUUIDPipe) styleId: string,
  ): Promise<TemplateStyleDto> {
    this.logger.log(`Request to get template style by ID: ${styleId}`);
    return this.templatesService.getTemplateStyleById(styleId);
  }
}
