import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TemplatesService } from './templates.service';
import { TemplateStyleDto, CreateTemplateStyleDto } from './dto/template.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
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
  ) {
    this.logger.setPath('cv');
  }

  @Post()
  @ApiOperation({ summary: 'Create a new template style' })
  @ApiBody({ type: CreateTemplateStyleDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Template style created successfully.',
    type: TemplateStyleDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid style data.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async createTemplateStyle(
    @Body() createStyleDto: CreateTemplateStyleDto,
  ): Promise<TemplateStyleDto> {
    this.logger.log(`Request to create template style: ${createStyleDto.name}`);
    return this.templatesService.createTemplateStyle(createStyleDto);
  }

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

  @Patch(':styleId')
  @ApiOperation({ summary: 'Update a template style' })
  @ApiParam({
    name: 'styleId',
    description: 'Unique identifier of the style (UUID)',
    type: 'string',
  })
  @ApiBody({
    type: CreateTemplateStyleDto,
    description: 'Partial update data for the style',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Style updated successfully.',
    type: TemplateStyleDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid style data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Style not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async updateTemplateStyle(
    @Param('styleId', ParseUUIDPipe) styleId: string,
    @Body() updateStyleDto: Partial<CreateTemplateStyleDto>,
  ): Promise<TemplateStyleDto> {
    this.logger.log(`Request to update template style ${styleId}`);
    // Note: You might want to create a separate UpdateTemplateStyleDto for better validation
    return this.templatesService.updateTemplateStyle(styleId, updateStyleDto);
  }

  @Delete(':styleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a template style' })
  @ApiParam({
    name: 'styleId',
    description: 'Unique identifier of the style (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Style deleted successfully.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Cannot delete style with templates.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Style not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async deleteTemplateStyle(
    @Param('styleId', ParseUUIDPipe) styleId: string,
  ): Promise<void> {
    this.logger.log(`Request to delete template style ${styleId}`);
    await this.templatesService.deleteTemplateStyle(styleId);
  }
}
