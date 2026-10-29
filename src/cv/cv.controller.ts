import {
  Controller,
  Post, // Added Post decorator
  Get,
  Body,
  Param,
  Delete,
  Put,
  Patch,
  Query,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  UseGuards,
  Req, // To get user from request
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import { CvStatus } from '@prisma/client';
import { CvService } from './cv.service';
import { CvBulkService } from './cv-bulk.service';
import {
  BulkCvActionDto,
  BulkCvActionResultDto,
  UpdateCvMetadataDto,
  CvMetadataDto,
  PaginatedCvMetadataListDto,
  CvDownloadUrlDto,
  CvWithTemplateDto,
  UpdateCvCustomizationDto,
  UpdateCvStatusDto,
  UpdateCvContentPayloadDto,
} from './dto/cv.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport'; // Import AuthGuard
import { Throttle } from '@nestjs/throttler';
import { UserThrottlerGuard } from '../common/guards/user-throttle.guard';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface'; // Import the defined interface
import {
  CvLineRewriteService,
  REWRITE_LINE_RATE_LIMIT,
  REWRITE_LINE_THROTTLE,
} from './cv-line-rewrite.service';
import {
  REWRITE_INSTRUCTION_MAX_LENGTH,
  RewriteLineDto,
  RewriteLineResponseDto,
} from './dto/rewrite-line.dto';

@ApiTags('CVs')
@Controller('cvs')
@UseGuards(AuthGuard('jwt')) // Protect all routes in this controller
@ApiBearerAuth() // Indicates that JWT is expected for Swagger
export class CvController {
  constructor(
    private readonly cvService: CvService,
    private readonly cvBulkService: CvBulkService,
    private readonly cvLineRewriteService: CvLineRewriteService,
  ) {}

  @Get() // Uncommented
  @ApiOperation({ summary: 'List all CVs for the authenticated user' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number for pagination',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Number of items per page',
    example: 10,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'A paginated list of CV metadata.',
    type: PaginatedCvMetadataListDto,
  })
  async findAll(
    @Req() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
  ): Promise<PaginatedCvMetadataListDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.listCvsForUser(auth0UserId, page, limit);
  }

  // Declared before the `:id` routes, so `bulk` is never read as a CV id.
  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Apply one action to several CVs',
    description:
      'Delete, archive, restore, favorite, unfavorite, add_tags or remove_tags on 1 to 100 of your CVs, answered per CV. Ids that are not your CVs fail as not_found. Every action but delete leaves updated_at as it was.',
  })
  @ApiBody({ type: BulkCvActionDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CVs the action succeeded and failed for.',
    type: BulkCvActionResultDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  async bulk(
    @Body() bulkCvActionDto: BulkCvActionDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<BulkCvActionResultDto> {
    const auth0UserId = req.user.auth0_user_id;
    const result = await this.cvBulkService.applyBulkAction(
      auth0UserId,
      bulkCvActionDto,
    );
    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get metadata for a specific CV' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata to retrieve',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The requested CV metadata.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV metadata not found.',
  })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.getCvMetadataById(
      auth0UserId,
      id,
    ) as unknown as Promise<CvMetadataDto>;
  }

  @Get(':id/view')
  @ApiOperation({
    summary: 'Get full CV data with template for preview rendering',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV to retrieve for viewing',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CV metadata with its full template.',
    type: CvWithTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV not found.',
  })
  async findOneWithTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvWithTemplateDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.getCvWithTemplate(
      auth0UserId,
      id,
    ) as unknown as Promise<CvWithTemplateDto>;
  }

  @Get(':id/thumbnail-url')
  @ApiOperation({
    summary: 'Get signed URL for CV thumbnail',
    description:
      'Returns a time-limited signed URL for accessing the CV thumbnail image.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata',
    type: String,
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
    status: HttpStatus.NOT_FOUND,
    description: 'CV or thumbnail not found.',
  })
  async getThumbnailUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ url: string }> {
    const auth0UserId = req.user.auth0_user_id;
    const url = await this.cvService.getCvThumbnailSignedUrl(auth0UserId, id);
    return { url };
  }

  @Get(':id/download-url')
  @ApiOperation({ summary: 'Get a secure download URL for a generated PDF CV' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Download URL for the PDF.',
    type: CvDownloadUrlDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV or PDF not found.',
  })
  async getDownloadUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvDownloadUrlDto> {
    const auth0UserId = req.user.auth0_user_id;
    const urlResult = await this.cvService.getCvDownloadUrl(auth0UserId, id);

    if (!urlResult.success) {
      throw urlResult.error;
    }

    // Track download activity
    const trackResult = await this.cvService.trackDownload(auth0UserId, id);
    if (!trackResult.success) {
      throw trackResult.error;
    }

    return { downloadUrl: urlResult.data };
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update CV metadata (e.g., name, favorite status)' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata to update',
    type: String,
  })
  @ApiBody({ type: UpdateCvMetadataDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CV metadata has been successfully updated.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV metadata not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateCvMetadataDto: UpdateCvMetadataDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.updateCvMetadata(
      auth0UserId,
      id,
      updateCvMetadataDto,
    ) as unknown as Promise<CvMetadataDto>;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Partially update CV metadata' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata to update',
    type: String,
  })
  @ApiBody({ type: UpdateCvMetadataDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CV metadata has been successfully updated.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV metadata not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  async patchMetadata(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateCvMetadataDto: UpdateCvMetadataDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    const result = await this.cvService.patchCvMetadata(
      auth0UserId,
      id,
      updateCvMetadataDto,
    );
    if (!result.success) {
      throw result.error;
    }
    return result.data as unknown as CvMetadataDto;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a CV (metadata and stored PDF)' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata to delete',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'The CV has been successfully deleted.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV metadata not found.',
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    const auth0UserId = req.user.auth0_user_id;
    await this.cvService.deleteCv(auth0UserId, id);
  }

  @Post(':id/finalize-pdf')
  @ApiOperation({ summary: 'Finalize and generate PDF for a CV' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV metadata to finalize',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'PDF generated and download URL provided.',
    // TODO: Create a DTO for this response, e.g., FinalizePdfResponseDto { downloadUrl: string, pdfFileName: string }
    type: CvDownloadUrlDto, // Using existing DTO for now, might need adjustment
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV metadata not found or data incomplete.',
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Could not generate or store PDF.',
  })
  async finalizePdf(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ downloadUrl: string; pdfFileName: string }> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.generateAndStorePdf(
      auth0UserId,
      id,
    ) as unknown as Promise<{ downloadUrl: string; pdfFileName: string }>;
  }
  @Post(':id/finalize')
  @ApiOperation({ summary: 'Finalize a CV (sets status to FINALIZED)' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CV has been successfully finalized.',
    type: CvMetadataDto,
  })
  async finalize(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    // Note: In a real app, this might also trigger PDF generation if not already done.
    // For now, it just updates the status.
    return this.cvService.updateCvStatus(
      auth0UserId,
      id,
      CvStatus.FINALIZED,
    ) as unknown as Promise<CvMetadataDto>;
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive a CV' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CV has been successfully archived.',
    type: CvMetadataDto,
  })
  async archive(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.updateCvStatus(
      auth0UserId,
      id,
      CvStatus.ARCHIVED,
    ) as unknown as Promise<CvMetadataDto>;
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Duplicate a CV' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'The CV has been successfully duplicated.',
    type: CvMetadataDto,
  })
  async duplicate(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.duplicateCv(
      auth0UserId,
      id,
    ) as unknown as Promise<CvMetadataDto>;
  }

  @Post(':id/rewrite-line')
  @HttpCode(HttpStatus.OK)
  // After the class-level JWT guard, so the limit is per user, not per IP.
  @UseGuards(UserThrottlerGuard)
  @Throttle(REWRITE_LINE_THROTTLE)
  @ApiOperation({
    summary: 'Rewrite one line of a CV with Curri (one paid model call)',
    description:
      "Returns the rewritten text and leaves the CV as it is: the editor shows it as a tracked change. Uses the fast model of the given provider, and deducts the call's usage with its model name.",
  })
  @ApiParam({ name: 'id', description: 'UUID of the CV', type: String })
  @ApiBody({ type: RewriteLineDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The rewritten line.',
    type: RewriteLineResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: `Invalid path, blank text, or an instruction over ${REWRITE_INSTRUCTION_MAX_LENGTH} characters.`,
  })
  @ApiResponse({
    status: HttpStatus.PAYMENT_REQUIRED,
    description: 'The balance is below the estimated cost.',
  })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'CV not found.' })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'LINE_CHANGED: the CV no longer holds `text` at `path`.',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description: `More than ${REWRITE_LINE_RATE_LIMIT} rewrites in a minute.`,
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description: 'The model call failed or returned no text.',
  })
  rewriteLine(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RewriteLineDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<RewriteLineResponseDto> {
    return this.cvLineRewriteService.rewrite(req.user.auth0_user_id, id, dto);
  }

  @Put(':id/content')
  @ApiOperation({
    summary: 'Update CV preview content (for inline editing)',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV to update content for',
    type: String,
  })
  @ApiBody({
    schema: {
      type: 'object',
      description: 'Partial preview content updates',
      additionalProperties: true,
    },
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'CV content updated successfully.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid content data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV not found.',
  })
  async updateCvContent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() payload: UpdateCvContentPayloadDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;

    const result = await this.cvService.updateCvContent(
      auth0UserId,
      id,
      payload,
    );

    if (!result.success) {
      throw result.error;
    }

    return result.data as unknown as CvMetadataDto;
  }

  @Put(':id/customization')
  @ApiOperation({
    summary:
      'Update CV customization (style overrides, section visibility, template switch)',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV to customize',
    type: String,
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        style_overrides: {
          type: 'object',
          description: 'Style overrides as partial StyleVariables object',
        },
        section_visibility: {
          type: 'object',
          description: 'Section visibility settings',
          example: {
            experience: true,
            education: true,
            skills: false,
            projects: true,
          },
        },
        template_id: {
          type: 'string',
          format: 'uuid',
          description: 'Switch to a different template',
        },
        expected_updated_at: {
          type: 'string',
          format: 'date-time',
          description:
            'The updated_at this client last saw; a different current value refuses the save with 409',
        },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'CV customization updated successfully.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid customization data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV not found.',
  })
  async updateCvCustomization(
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    customization: UpdateCvCustomizationDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.updateCvCustomization(
      auth0UserId,
      id,
      customization,
    ) as unknown as Promise<CvMetadataDto>;
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update CV status' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV to update status for',
    type: String,
  })
  @ApiBody({ type: UpdateCvStatusDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The CV status has been successfully updated.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid status value.',
  })
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateCvStatusDto: UpdateCvStatusDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.updateCvStatus(
      auth0UserId,
      id,
      updateCvStatusDto.status,
    ) as unknown as Promise<CvMetadataDto>;
  }
}
