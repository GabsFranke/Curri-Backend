import {
  BadRequestException,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { ImageTooLargeInterceptor } from '../common/interceptors/image-too-large.interceptor';
import { UserPhotoService } from './user-photo.service';

/** The user's CV photo. It lives here, not in UsersModule, which does not import CvModule. */
@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('users/me/photo')
export class UserPhotoController {
  constructor(private readonly userPhotoService: UserPhotoService) {}

  /** Multipart: one `photo` part, kept in memory (`file.buffer`). */
  @Post()
  @UseInterceptors(
    ImageTooLargeInterceptor,
    FileInterceptor('photo', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  @Throttle({ long: { limit: 20, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Set the CV photo',
    description:
      'Takes a JPEG, PNG or WebP of at most 5 MB and stores it as a JPEG of at most 800 px a side, without metadata. Replaces the previous photo.',
  })
  @ApiCreatedResponse({ description: '{ photo_storage_key }' })
  @ApiBadRequestResponse({
    description: 'No file, over 5 MB, or not a JPEG, PNG or WebP',
  })
  upload(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ photo_storage_key: string }> {
    if (!file) {
      throw new BadRequestException('Send the photo in the "photo" field');
    }
    return this.userPhotoService.upload(req.user.auth0_user_id, file.buffer);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the CV photo' })
  @ApiNoContentResponse({
    description: 'The photo is removed, or there was none',
  })
  remove(@Req() req: AuthenticatedRequest): Promise<void> {
    return this.userPhotoService.remove(req.user.auth0_user_id);
  }
}
