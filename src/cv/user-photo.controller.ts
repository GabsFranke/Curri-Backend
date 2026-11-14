import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
  ApiNotFoundResponse,
  ApiOperation,
  ApiQuery,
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
      throw new BadRequestException({
        message: 'Send the photo in the "photo" field',
        code: 'PHOTO_FIELD_MISSING',
      });
    }
    return this.userPhotoService.upload(req.user.auth0_user_id, file.buffer);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove the profile photo',
    description:
      'CVs with their own photo keep it, unless everywhere=true, which removes it from all of them too.',
  })
  @ApiQuery({ name: 'everywhere', required: false, type: Boolean })
  @ApiNoContentResponse({
    description: 'The photo is removed, or there was none',
  })
  remove(
    @Req() req: AuthenticatedRequest,
    @Query('everywhere') everywhere?: string,
  ): Promise<void> {
    return this.userPhotoService.remove(
      req.user.auth0_user_id,
      everywhere === 'true',
    );
  }
}

/** The photo of one CV: its own, or the profile photo it follows. */
@ApiTags('CVs')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('cvs/:id/photo')
export class CvPhotoController {
  constructor(private readonly userPhotoService: UserPhotoService) {}

  @Get()
  @ApiOperation({ summary: 'Get the photo of a CV' })
  @ApiOkResponse({
    description:
      "{ photo, original, focus, own }: the photo the CV prints, as in the profile route, and whether it is the CV's own",
  })
  @ApiNotFoundResponse({ description: 'The CV is not yours' })
  get(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): ReturnType<UserPhotoService['photoForCv']> {
    return this.userPhotoService.photoForCv(req.user.auth0_user_id, id);
  }

  @Patch('focus')
  // After the class-level JWT guard, so the limit is per user, not per IP.
  @UseGuards(UserThrottlerGuard)
  @Throttle({ user: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Frame the photo of a CV',
    description:
      'A CV that follows the profile photo takes it as its own first, so no other CV changes.',
  })
  @ApiOkResponse({ description: '{ focus }' })
  @ApiBadRequestResponse({
    description: 'A value out of range, an extra property, or no photo',
  })
  @ApiNotFoundResponse({ description: 'The CV is not yours' })
  async setFocus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PhotoFocusDto,
  ): Promise<{ focus: PhotoFocus }> {
    const focus = { x: dto.x, y: dto.y, zoom: dto.zoom };
    await this.userPhotoService.setFocusForCv(
      req.user.auth0_user_id,
      id,
      focus,
    );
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
    summary: 'Set the photo of a CV',
    description:
      "Takes a JPEG, PNG or WebP of at most 5 MB, as the only part of the request. Replaces the CV's own photo and resets its framing. Without a profile photo, it becomes that too.",
  })
  @ApiCreatedResponse({ description: '{ photo_storage_key }' })
  @ApiBadRequestResponse({
    description:
      'No file, an extra field or file, over 5 MB, or not a JPEG, PNG or WebP',
  })
  @ApiNotFoundResponse({ description: 'The CV is not yours' })
  upload(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ photo_storage_key: string }> {
    if (!file) {
      throw new BadRequestException({
        message: 'Send the photo in the "photo" field',
        code: 'PHOTO_FIELD_MISSING',
      });
    }
    return this.userPhotoService.uploadForCv(
      req.user.auth0_user_id,
      id,
      file.buffer,
    );
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove the photo of a CV',
    description: 'The CV then shows the profile photo, or the placeholder.',
  })
  @ApiNoContentResponse({ description: 'The CV photo is removed' })
  @ApiNotFoundResponse({ description: 'The CV is not yours' })
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.userPhotoService.removeForCv(req.user.auth0_user_id, id);
  }
}
