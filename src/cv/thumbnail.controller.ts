import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Res,
  UseGuards,
  Req,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';

@ApiTags('Thumbnails')
@Controller('thumbnails')
@UseGuards(AuthGuard('jwt'))
@ApiBearerAuth()
export class ThumbnailController {
  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  @Get('cvs/:id')
  @ApiOperation({ summary: 'Get CV thumbnail image' })
  getCvThumbnail(
    @Param('id', ParseUUIDPipe) cvId: string,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    const auth0UserId = req.user.auth0_user_id;
    const localStoragePath = this.configService.get<string>(
      'LOCAL_STORAGE_PATH',
      'uploads',
    );

    // Construct the thumbnail path
    const thumbnailPath = join(
      process.cwd(),
      localStoragePath,
      'thumbnails',
      auth0UserId,
      'cvs',
      `cv-${cvId}.jpg`,
    );

    // Check if file exists
    if (!existsSync(thumbnailPath)) {
      this.logger.warn(
        `Thumbnail not found for CV ${cvId} at path: ${thumbnailPath}`,
      );
      throw new NotFoundException('Thumbnail not found');
    }

    // Set proper headers
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=86400', // Cache for 1 day
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ETag: `"${cvId}"`,
    });

    // Create a read stream with proper error handling
    const stream = createReadStream(thumbnailPath);

    // Handle stream errors
    stream.on('error', (error) => {
      this.logger.error(
        `Error streaming thumbnail for CV ${cvId}: ${error.message}`,
        error.stack,
      );
    });

    // Return StreamableFile which properly manages the stream lifecycle
    return new StreamableFile(stream);
  }

  @Get('templates/:id')
  @ApiOperation({ summary: 'Get template thumbnail image' })
  getTemplateThumbnail(
    @Param('id', ParseUUIDPipe) templateId: string,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    const auth0UserId = req.user.auth0_user_id;
    const localStoragePath = this.configService.get<string>(
      'LOCAL_STORAGE_PATH',
      'uploads',
    );

    // Construct the thumbnail path
    const thumbnailPath = join(
      process.cwd(),
      localStoragePath,
      'thumbnails',
      auth0UserId,
      'templates',
      `template-${templateId}.jpg`,
    );

    // Check if file exists
    if (!existsSync(thumbnailPath)) {
      this.logger.warn(
        `Thumbnail not found for template ${templateId} at path: ${thumbnailPath}`,
      );
      throw new NotFoundException('Thumbnail not found');
    }

    // Set proper headers
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ETag: `"${templateId}"`,
    });

    // Create a read stream with proper error handling
    const stream = createReadStream(thumbnailPath);

    // Handle stream errors
    stream.on('error', (error) => {
      this.logger.error(
        `Error streaming thumbnail for template ${templateId}: ${error.message}`,
        error.stack,
      );
    });

    // Return StreamableFile which properly manages the stream lifecycle
    return new StreamableFile(stream);
  }
}
