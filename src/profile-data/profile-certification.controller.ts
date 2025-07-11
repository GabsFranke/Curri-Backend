import { Request } from 'express';
import { AppUser } from '@prisma/client';
import {
  Controller,
  Get,
  Param,
  Req,
  UseGuards,
  Post,
  Put,
  Delete,
  Body,
  HttpCode,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProfileCertificationService } from './profile-certification.service';
import {
  CreateCertificationItemDto,
  CertificationItemDto,
  UpdateCertificationItemDto,
} from './dto';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('User Profile - Certifications')
@ApiBearerAuth()
@Controller('users/me/profile/certifications')
@UseGuards(AuthGuard('jwt'))
export class ProfileCertificationController {
  constructor(
    private readonly profileCertificationService: ProfileCertificationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/certification');
  }

  @Post()
  @ApiOperation({
    summary: "Add a new certification item to the user's profile",
  })
  @ApiBody({ type: CreateCertificationItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created certification item.',
    type: CertificationItemDto,
  })
  async addCertificationItem(
    @Body() createCertificationDto: CreateCertificationItemDto,
    @Req() req: Request,
  ): Promise<CertificationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/certifications called by user ${auth0UserId}`,
    );
    return this.profileCertificationService.addCertificationItem(
      auth0UserId,
      createCertificationDto,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all certification items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of certification items.',
    type: [CertificationItemDto],
  })
  async getCertificationItems(
    @Req() req: Request,
  ): Promise<CertificationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/certifications called by user ${auth0UserId}`,
    );
    return this.profileCertificationService.getCertificationItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific certification item by ID' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the certification item.',
  })
  @ApiResponse({
    status: 200,
    description: 'The certification item.',
    type: CertificationItemDto,
  })
  @ApiResponse({ status: 404, description: 'Certification item not found.' })
  async getCertificationItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<CertificationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/certifications/${itemId} called by user ${auth0UserId}`,
    );
    const certificationItem =
      await this.profileCertificationService.getCertificationItem(
        auth0UserId,
        itemId,
      );
    if (!certificationItem) {
      this.logger.warn(
        `Certification item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(
        `Certification item with ID ${itemId} not found`,
      );
    }
    return certificationItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing certification item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the certification item to update.',
  })
  @ApiBody({ type: UpdateCertificationItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated certification item.',
    type: CertificationItemDto,
  })
  @ApiResponse({ status: 404, description: 'Certification item not found.' })
  async updateCertificationItem(
    @Param('itemId') itemId: string,
    @Body() updateCertificationDto: UpdateCertificationItemDto,
    @Req() req: Request,
  ): Promise<CertificationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/certifications/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileCertificationService.updateCertificationItem(
      auth0UserId,
      itemId,
      updateCertificationDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a certification item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the certification item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Certification item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Certification item not found.' })
  async deleteCertificationItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<void> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `DELETE /users/me/profile/certifications/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileCertificationService.deleteCertificationItem(
      auth0UserId,
      itemId,
    );
  }
}
