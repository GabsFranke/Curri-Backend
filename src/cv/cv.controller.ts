import {
  Controller,
  // Get, // Commented out as methods using it are commented
  // Post, // Commented out as methods using it are commented
  Body,
  Param,
  // Delete, // Commented out as methods using it are commented
  Put,
  // Query, // Commented out as methods using it are commented
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  UseGuards,
  Req, // To get user from request
  // DefaultValuePipe, // Commented out as methods using it are commented
  // ParseIntPipe, // Commented out as methods using it are commented
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CvService } from './cv.service';
import {
  // CreateCvRequestDto, // Commented out as methods using it are commented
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

  // This endpoint might be more for direct creation if not handled by an agent flow initially.
  // The generateAndSaveCv in service expects auth0UserId.
  // @Post('generate')
  // @ApiOperation({ summary: 'Generate a new CV (HTML, PDF, and metadata)' })
  // @ApiResponse({
  //   status: HttpStatus.CREATED,
  //   description: 'The CV has been successfully generated and metadata saved.',
  //   type: CvMetadataDto,
  // })
  // @ApiResponse({
  //   status: HttpStatus.BAD_REQUEST,
  //   description: 'Invalid input data.',
  // })
  // async generateCv(
  //   @Body() createCvDto: CreateCvRequestDto,
  //   @Req() req: AuthenticatedRequest,
  // ): Promise<CvMetadataDto> {
  //   const auth0UserId = req.user.auth0_user_id; // Use actual user ID from AppUser
  //   const cvMetadata = await this.cvService.generateAndSaveCv(
  //     auth0UserId,
  //     createCvDto,
  //   );
  //   return cvMetadata as CvMetadataDto; // Cast if service returns Prisma type
  // }

  // @Get()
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
  // async findAll(
  //   @Req() req: AuthenticatedRequest,
  //   @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
  //   @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
  // ): Promise<PaginatedCvMetadataListDto> {
  //   const auth0UserId = req.user.auth0_user_id; // Use actual user ID
  //   return this.cvService.listCvsForUser(auth0UserId, page, limit);
  // }

  // @Get(':id')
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
  // async findOne(
  //   @Param('id', ParseUUIDPipe) id: string,
  //   @Req() req: AuthenticatedRequest,
  // ): Promise<CvMetadataDto> {
  //   const auth0UserId = req.user.auth0_user_id; // Use actual user ID
  //   return this.cvService.getCvMetadataById(id, auth0UserId);
  // }

  // @Get(':id/download-url')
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
  // async getDownloadUrl(
  //   @Param('id', ParseUUIDPipe) id: string,
  //   @Req() req: AuthenticatedRequest,
  // ): Promise<CvDownloadUrlDto> {
  //   const auth0UserId = req.user.auth0_user_id; // Use actual user ID
  //   const url = await this.cvService.getCvDownloadUrl(id, auth0UserId);
  //   return { downloadUrl: url };
  // }

  // @Put(':id')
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
  // async update(
  //   @Param('id', ParseUUIDPipe) id: string,
  //   @Body() updateCvMetadataDto: UpdateCvMetadataDto,
  //   @Req() req: AuthenticatedRequest,
  // ): Promise<CvMetadataDto> {
  //   const auth0UserId = req.user.auth0_user_id; // Use actual user ID
  //   return this.cvService.updateCvMetadata(
  //     id,
  //     auth0UserId,
  //     updateCvMetadataDto,
  //   );
  // }

  // @Delete(':id')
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
  // async remove(
  //   @Param('id', ParseUUIDPipe) id: string,
  //   @Req() req: AuthenticatedRequest,
  // ): Promise<void> {
  //   const auth0UserId = req.user.auth0_user_id; // Use actual user ID
  //   await this.cvService.deleteCv(id, auth0UserId);
  // }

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
}
