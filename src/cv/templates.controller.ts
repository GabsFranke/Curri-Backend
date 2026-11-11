import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { sceneRuntimeVersion } from './scene-runtime/scene-runtime';
import { TemplatesService, VIEW_SCENE_SCALE } from './templates.service';
import {
  DetailedTemplateDto,
  CreateTemplateDto,
  UpdateTemplateDto,
  PaginatedTemplatesDto,
  TemplateRowsDto,
  TemplateStyleInUseDto,
  MostUsedTemplateDto,
  ComposedTemplateDto,
  RenderTemplateDto,
  RenderedTemplateDto,
  SamplePersonasDto,
} from './dto/template.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiQuery,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';

@ApiTags('Templates')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('templates')
export class TemplatesController {
  constructor(
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a new template' })
  @ApiBody({ type: CreateTemplateDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Template created successfully.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid template data.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async createTemplate(
    @Body() createTemplateDto: CreateTemplateDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<DetailedTemplateDto> {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Request to create template`);
    return this.templatesService.createTemplate(auth0UserId, createTemplateDto);
  }

  @Get()
  @ApiOperation({
    summary:
      'Get templates for authenticated user with pagination and filtering',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Items per page',
    example: 10,
  })
  @ApiQuery({
    name: 'styleId',
    required: false,
    type: String,
    description: 'Filter by style ID',
  })
  @ApiQuery({
    name: 'isPublic',
    required: false,
    type: Boolean,
    description: 'Filter by public/private templates',
  })
  @ApiQuery({
    name: 'group',
    required: false,
    type: String,
    description:
      '`yours` (your own), `everything` (every public one), `with-photo` / `without-photo` (public ones with or without a photo spot), or a style id (public ones with that style). Without it: your own and the public ones.',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description:
      'Search (case-insensitive) in name, description and style names',
  })
  @ApiQuery({
    name: 'sort',
    required: false,
    type: String,
    enum: ['newest', 'oldest', 'name_asc', 'name_desc'],
    description: 'Order of the list (default newest); anything else is 400',
  })
  @ApiQuery({
    name: 'photo',
    required: false,
    type: Boolean,
    description: 'true lists only templates with a photo spot',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns paginated list of templates.',
    type: PaginatedTemplatesDto,
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async getTemplates(
    @Req() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
    @Query('styleId') styleIds?: string | string[],
    @Query('isPublic', new DefaultValuePipe(undefined)) isPublic?: boolean,
    @Query('group') group?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('photo') photo?: string,
  ): Promise<PaginatedTemplatesDto> {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Request to get templates, page: ${page}, limit: ${limit}`);
    // Normalize styleIds to always be an array
    const normalizedStyleIds = Array.isArray(styleIds)
      ? styleIds
      : styleIds
        ? [styleIds]
        : undefined;

    return this.templatesService.getTemplatesForUser(
      auth0UserId,
      page,
      limit,
      isPublic,
      normalizedStyleIds,
      group || undefined,
      q,
      { sort: sort || undefined, photo: photo === 'true' },
    );
  }

  // Declared before ':templateId', which would take "styles-in-use" for an id
  @Get('styles-in-use')
  @ApiOperation({
    summary:
      'The styles on the templates you can see (yours and public), most used first',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns the styles with their template counts.',
    type: [TemplateStyleInUseDto],
  })
  getStylesInUse(
    @Req() req: AuthenticatedRequest,
  ): Promise<TemplateStyleInUseDto[]> {
    return this.templatesService.getStylesInUse(req.user.auth0_user_id);
  }

  // Declared before ':templateId', which would take "most-used" for an id
  @Get('most-used')
  @ApiOperation({
    summary:
      'The templates your CVs use, the most used first, as list items with cv_count',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Templates to return, 1 to 24 (default 6)',
    example: 6,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      'Returns the templates (a plain array), ranked by the number of your CVs that use them.',
    type: [MostUsedTemplateDto],
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  getMostUsedTemplates(
    @Req() req: AuthenticatedRequest,
    @Query('limit', new DefaultValuePipe(6), ParseIntPipe) limit: number,
  ): Promise<MostUsedTemplateDto[]> {
    return this.templatesService.getMostUsedTemplates(
      req.user.auth0_user_id,
      limit,
    );
  }

  // Declared before ':templateId', which would take "rows" for an id
  @Get('rows')
  @ApiOperation({
    summary:
      'A batch of the gallery rows (one per style, or with and without photo) with their first templates',
  })
  @ApiQuery({
    name: 'by',
    required: true,
    type: String,
    enum: ['style', 'photo'],
    description:
      '`style`: one row per style, the biggest first. `photo`: with and without photo.',
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    type: Number,
    description: 'The first row of the batch (default 0)',
    example: 0,
  })
  @ApiQuery({
    name: 'rows',
    required: false,
    type: Number,
    description: 'Rows in the batch, 1 to 20 (default 6)',
    example: 6,
  })
  @ApiQuery({
    name: 'cards',
    required: false,
    type: Number,
    description: 'Templates in each row, 1 to 12 (default 6)',
    example: 6,
  })
  @ApiQuery({
    name: 'sort',
    required: false,
    type: String,
    enum: ['newest', 'oldest', 'name_asc', 'name_desc'],
    description:
      'Order of the templates in a row (default newest); anything else is 400',
  })
  @ApiQuery({
    name: 'photo',
    required: false,
    type: Boolean,
    description: 'true counts only templates with a photo spot',
  })
  @ApiQuery({
    name: 'styleId',
    required: false,
    type: String,
    description:
      'Narrow to these styles (repeatable): only their rows, or only templates with any of them',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns the batch of rows and the templates they show.',
    type: TemplateRowsDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Unknown by or sort.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  getTemplateRows(
    @Query('by') by: string,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('rows', new DefaultValuePipe(6), ParseIntPipe) rows: number,
    @Query('cards', new DefaultValuePipe(6), ParseIntPipe) cards: number,
    @Query('sort') sort?: string,
    @Query('photo') photo?: string,
    @Query('styleId') styleIds?: string | string[],
  ): Promise<TemplateRowsDto> {
    const normalizedStyleIds = Array.isArray(styleIds)
      ? styleIds
      : styleIds
        ? [styleIds]
        : undefined;
    return this.templatesService.getTemplateRows(by, {
      offset,
      rows,
      cards,
      sort: sort || undefined,
      photo: photo === 'true',
      styleIds: normalizedStyleIds,
    });
  }

  @Get(':templateId')
  @ApiOperation({ summary: 'Get a single template by ID' })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns the template details.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Template is private and belongs to another user.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async getTemplateById(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<DetailedTemplateDto> {
    this.logger.log(`Request to get template by ID: ${templateId}`);
    await this.templatesService.assertCanReadTemplate(
      templateId,
      req.user.auth0_user_id,
    );
    return this.templatesService.getTemplateById(templateId);
  }

  @Patch(':templateId')
  @ApiOperation({
    summary: 'Update a template (user can only update their own templates)',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiBody({ type: UpdateTemplateDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Template updated successfully.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid template data.',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Can only update own templates.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async updateTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() updateTemplateDto: UpdateTemplateDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<DetailedTemplateDto> {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Request to update template ${templateId}`);
    return this.templatesService.updateTemplate(
      templateId,
      auth0UserId,
      updateTemplateDto,
    );
  }

  @Delete(':templateId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a template (user can only delete their own templates)',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Template deleted successfully.',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Can only delete own templates.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Cannot delete template in use.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async deleteTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Request to delete template ${templateId}`);
    await this.templatesService.deleteTemplate(templateId, auth0UserId);
  }

  @Post(':templateId/duplicate')
  @ApiOperation({ summary: 'Duplicate a template' })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template to duplicate (UUID)',
    type: 'string',
  })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'New name for duplicated template',
        },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Template duplicated successfully.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Cannot access template.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async duplicateTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthenticatedRequest,
  ): Promise<DetailedTemplateDto> {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Request to duplicate template ${templateId}`);
    const newName =
      body && typeof body.name === 'string' ? body.name : undefined;
    return this.templatesService.duplicateTemplate(
      templateId,
      auth0UserId,
      newName,
    );
  }

  @Get(':templateId/thumbnail-url')
  @ApiOperation({
    summary: 'Get signed URL for template thumbnail',
    description:
      'Returns a time-limited signed URL for accessing the template thumbnail image.',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns signed URL for thumbnail.',
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string', example: 'https://storage.googleapis.com/...' },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Template is private and belongs to another user.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template or thumbnail not found.',
  })
  async getThumbnailUrl(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ url: string }> {
    this.logger.log(`Request to get thumbnail URL for template: ${templateId}`);
    await this.templatesService.assertCanReadTemplate(
      templateId,
      req.user.auth0_user_id,
    );
    const url = await this.templatesService.getThumbnailSignedUrl(templateId);
    return { url };
  }

  @Post(':templateId/generate-thumbnail')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Generate thumbnail for a template',
    description:
      'Queues the card and the page images of one of your own templates and returns at once; they are made one at a time in the background. This is useful for regenerating them after template updates.',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Image generation queued.',
    schema: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        templateId: { type: 'string' },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Only the owner can generate a thumbnail.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Failed to generate thumbnail.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async generateThumbnail(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ message: string; templateId: string }> {
    this.logger.log(`Request to generate thumbnail for template ${templateId}`);
    await this.templatesService.assertOwnsTemplate(
      templateId,
      req.user.auth0_user_id,
    );
    this.templatesService.queueImageGeneration(templateId);
    return {
      message: 'Thumbnail generation queued',
      templateId,
    };
  }

  @Post(':templateId/render')
  @HttpCode(HttpStatus.OK)
  // Runs on every committed edit in the template editor, which sends one
  // request at a time, so the limits stay low: each render holds the server's
  // only thread for its whole compile. Short keeps the global value.
  @Throttle({
    medium: { limit: 60, ttl: 10_000 },
    long: { limit: 300, ttl: 60_000 },
  })
  @ApiOperation({
    summary: 'Render a template with CV data',
    description:
      'Composes the template and renders it with the given data (or the sample data) through the same compile the PDF export uses. Returns sanitized HTML without the CSS, which /compose supplies.',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiBody({ type: RenderTemplateDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Template rendered successfully.',
    type: RenderedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Template is private and belongs to another user.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid body or failed to compose template.',
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      'The template does not render (code TEMPLATE_RENDER_FAILED), for example an unknown helper.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async renderTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() body: RenderTemplateDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<RenderedTemplateDto> {
    this.logger.log(`Request to render template ${templateId}`);
    await this.templatesService.assertCanReadTemplate(
      templateId,
      req.user.auth0_user_id,
    );
    return this.templatesService.renderTemplate(
      templateId,
      req.user.auth0_user_id,
      body.data,
      body.cvId,
      body.sample,
      body.style_variables,
      body.scenes,
    );
  }

  @Get(':templateId/sample-personas')
  @ApiOperation({
    summary: "List the personas a template's preview can show",
    description:
      'The made-up people whose CVs fill template previews, each with a small portrait, and the one this template shows when none is asked for. Pass an id as sample.persona to POST /templates/:templateId/render.',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The personas, in a stable order.',
    type: SamplePersonasDto,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Template is private and belongs to another user.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  async getSamplePersonas(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<SamplePersonasDto> {
    await this.templatesService.assertCanReadTemplate(
      templateId,
      req.user.auth0_user_id,
    );
    return this.templatesService.samplePersonas(templateId);
  }

  @Get(':templateId/compose')
  @ApiOperation({
    summary: 'Compose a template',
    description:
      'Combines layout, sections, and CSS into a final renderable template. Returns the composed HTML, CSS, style variables, and metadata about the composition.',
  })
  @ApiParam({
    name: 'templateId',
    description: 'Unique identifier of the template (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Template composed successfully.',
    type: ComposedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Template is private and belongs to another user.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Failed to compose template.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async composeTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ComposedTemplateDto> {
    this.logger.log(`Request to compose template ${templateId}`);
    await this.templatesService.assertCanReadTemplate(
      templateId,
      req.user.auth0_user_id,
    );
    // The browser gets the pictures from render, so none are drawn here
    const composed = await this.templatesService.composeTemplate(templateId, {
      scenes: false,
    });

    // Map ComposedTemplate to ComposedTemplateDto
    return {
      html: composed.html,
      css: composed.css,
      variables: composed.variables,
      metadata: composed.metadata,
      has_scenes: !!composed.scene_js,
      ...(composed.scene_js && {
        scene_js: composed.scene_js,
        scene_scale: VIEW_SCENE_SCALE,
        scene_runtime_version: sceneRuntimeVersion(),
      }),
    };
  }
}
