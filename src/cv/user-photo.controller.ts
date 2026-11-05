import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { UserThrottlerGuard } from '../common/guards/user-throttle.guard';
import { ImageTooLargeInterceptor } from '../common/interceptors/image-too-large.interceptor';
import { PhotoFocusDto } from './dto/photo-focus.dto';
import { UserPhotoService, type PhotoFocus } from './user-photo.service';

/** The user's CV photo. It lives here, not in UsersModule, which does not import CvModule. */
@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('users/me/photo')
export class UserPhotoController {
  constructor(private readonly userPhotoService: UserPhotoService) {}

  @Get()
  @ApiOperation({ summary: 'Get the CV photo' })
  @ApiOkResponse({
    description:
      '{ photo, original, focus }: the cropped photo and the stored file as data URIs and the framing; all null when there is no photo',
  })
  get(
    @Req() req: AuthenticatedRequest,
  ): ReturnType<UserPhotoService['photoFor']> {
    return this.userPhotoService.photoFor(req.user.auth0_user_id);
  }

  @Patch('focus')
  // After the class-level JWT guard, so the limit is per user, not per IP.
  @UseGuards(UserThrottlerGuard)
  @Throttle({ user: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Frame the CV photo',
    description:
      'Sets what goes in the centre of the photo and how close. Every template uses it.',
  })
  @ApiOkResponse({ description: '{ focus }' })
  @ApiBadRequestResponse({
    description: 'A value out of range, an extra property, or no photo',
  })
  async setFocus(
    @Req() req: AuthenticatedRequest,
    @Body() dto: PhotoFocusDto,
  ): Promise<{ focus: PhotoFocus }> {
    const focus = { x: dto.x, y: dto.y, zoom: dto.zoom };
    await this.userPhotoService.setFocus(req.user.auth0_user_id, focus);
    return { focus };
  }

  /** Multipart: one `photo` part and no other, kept in memory (`file.buffer`). */
  @Post()
  @UseInterceptors(
    ImageTooLargeInterceptor,
    FileInterceptor('photo', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
    }),
  )
  // After the class-level JWT guard, so the limit is per user, not per IP.
  @UseGuards(UserThrottlerGuard)
  @Throttle({ user: { limit: 10, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Set the CV photo',
    description:
      'Takes a JPEG, PNG or WebP of at most 5 MB, as the only part of the request, and stores it as a JPEG of at most 1600 px a side, without metadata. Replaces the previous photo.',
  })
  @ApiCreatedResponse({ description: '{ photo_storage_key }' })
  @ApiBadRequestResponse({
    description:
      'No file, an extra field or file, over 5 MB, or not a JPEG, PNG or WebP',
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
