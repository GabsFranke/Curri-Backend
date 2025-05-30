import {
  Controller,
  Post, // Added Post decorator
  Get, // Uncommented
  Body,
  Param,
  Delete, // Uncommented for later use
  Put,
  Query, // Uncommented
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  UseGuards,
  Req, // To get user from request
  DefaultValuePipe, // Uncommented
  ParseIntPipe, // Uncommented
  NotFoundException, // Added import
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CvService } from './cv.service';
import {
  CreateCvRequestDto, // Uncommented
  UpdateCvMetadataDto,
  CvMetadataDto,
  PaginatedCvMetadataListDto,
  CvDownloadUrlDto,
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
import { AuthenticatedRequest } from '../auth/authenticated-request.interface'; // Import the defined interface

@ApiTags('CVs')
@Controller('cvs')
@UseGuards(AuthGuard('jwt')) // Protect all routes in this controller
@ApiBearerAuth() // Indicates that JWT is expected for Swagger
export class CvController {
  constructor(private readonly cvService: CvService) {}

  // This endpoint creates the initial CV metadata.
  // Content generation is handled by agent interactions.
  @Post() // Changed from 'generate' to root POST for creating a resource
  @ApiOperation({ summary: 'Create initial CV metadata' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'The CV metadata has been successfully created.',
    type: CvMetadataDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  async generateCv(
    // Renamed to createCv for clarity, or keep generateCv if preferred
    @Body() createCvDto: CreateCvRequestDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    // The service method createInitialCvMetadata now handles this.
    // It does not involve agent interaction directly for initial metadata creation.
    const cvMetadata = await this.cvService.createInitialCvMetadata(
      auth0UserId,
      createCvDto.template_id,
      createCvDto.cv_name,
      createCvDto.job_description_context,
    );
    return cvMetadata as CvMetadataDto;
  }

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
    // Uncommented and implemented
    @Req() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
  ): Promise<PaginatedCvMetadataListDto> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.listCvsForUser(auth0UserId, page, limit);
  }

  @Get(':id') // Uncommented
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
    // Uncommented and implemented
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    const cvMetadata = await this.cvService.getCvMetadataById(auth0UserId, id); // Corrected service method call
    if (!cvMetadata) {
      throw new NotFoundException(`CV with ID ${id} not found for this user.`);
    }
    return cvMetadata as CvMetadataDto; // Cast if necessary, though service returns CvMetadata | null
  }

  @Get(':id/download-url') // Uncommented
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
    // Uncommented and implemented
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvDownloadUrlDto> {
    const auth0UserId = req.user.auth0_user_id;
    const url = await this.cvService.getCvDownloadUrl(auth0UserId, id); // Corrected service method call
    return { downloadUrl: url };
  }

  @Put(':id') // Uncommented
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
    // Uncommented and implemented
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateCvMetadataDto: UpdateCvMetadataDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id;
    const updatedCv = await this.cvService.updateCvMetadata(
      // Corrected service method call
      auth0UserId, // Swapped order to match service method
      id,
      updateCvMetadataDto,
    );
    return updatedCv as CvMetadataDto; // Cast if necessary
  }

  @Delete(':id') // Uncommented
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
    // Uncommented and implemented
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    const auth0UserId = req.user.auth0_user_id;
    await this.cvService.deleteCv(auth0UserId, id); // Corrected service method call
  }

  // Endpoint for updating preview content, potentially used by agents
  @Put(':id/preview-content')
  @ApiOperation({ summary: 'Update the preview content of a CV' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the CV to update',
    type: String,
  })
  @ApiBody({ description: 'The new preview content (JSON)', type: Object }) // Using generic Object for Swagger, validation is IsObject in DTO
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'CV preview content updated.',
    type: CvMetadataDto,
  })
  async updatePreviewContent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('preview_content') previewContent: Prisma.JsonValue,
    @Req() req: AuthenticatedRequest,
  ): Promise<CvMetadataDto> {
    const auth0UserId = req.user.auth0_user_id; // Use actual user ID
    return this.cvService.updateCvPreviewContent(
      id,
      auth0UserId,
      previewContent,
    );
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
    // Adjust DTO if created
    const auth0UserId = req.user.auth0_user_id;
    return this.cvService.generateAndStorePdf(auth0UserId, id);
  }
}
