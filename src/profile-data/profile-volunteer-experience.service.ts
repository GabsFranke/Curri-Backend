import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreateVolunteerExperienceItemDto,
  UpdateVolunteerExperienceItemDto,
  VolunteerExperienceItemDto,
} from './dto';
import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileVolunteerExperienceService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/volunteer');
    this.logger.log('ProfileVolunteerExperienceService initialized');
  }

  async addVolunteerExperienceItem(
    auth0UserId: string,
    data: CreateVolunteerExperienceItemDto,
  ): Promise<VolunteerExperienceItemDto> {
    this.logger.log(
      `Adding volunteer experience item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding volunteer experience.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult =
      await this.prisma.profileVolunteerExperience.aggregate({
        _max: { display_order: true },
        where: { auth0_user_id: auth0UserId },
      });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newVolunteerExp = await this.prisma.profileVolunteerExperience.create(
      {
        data: {
          auth0_user_id: auth0UserId,
          organization: data.organization,
          role: data.role,
          cause: data.cause,
          start_date: data.start_date ? new Date(data.start_date) : null,
          end_date: data.end_date ? new Date(data.end_date) : null,
          description: data.description,
          display_order: nextDisplayOrder,
          metadata:
            data.metadata === undefined || data.metadata === null
              ? Prisma.JsonNull
              : (data.metadata as Prisma.InputJsonValue),
          highlights: data.highlights,
        },
      },
    );
    return {
      id: newVolunteerExp.id,
      organization: newVolunteerExp.organization,
      role: newVolunteerExp.role,
      cause: newVolunteerExp.cause ?? undefined,
      start_date: newVolunteerExp.start_date ?? undefined,
      end_date: newVolunteerExp.end_date ?? undefined,
      description: newVolunteerExp.description ?? undefined,
      display_order: newVolunteerExp.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        newVolunteerExp.metadata,
        newVolunteerExp.id,
        'VolunteerExperience',
      ),
      highlights: newVolunteerExp.highlights
        ? [...newVolunteerExp.highlights]
        : undefined,
      created_at: newVolunteerExp.created_at,
      updated_at: newVolunteerExp.updated_at,
    };
  }

  async getVolunteerExperienceItems(
    auth0UserId: string,
  ): Promise<VolunteerExperienceItemDto[]> {
    this.logger.log(
      `Getting volunteer experience items for user ${auth0UserId}`,
    );
    const volunteerExps = await this.prisma.profileVolunteerExperience.findMany(
      {
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
        select: {
          id: true,
          organization: true,
          role: true,
          cause: true,
          start_date: true,
          end_date: true,
          description: true,
          display_order: true,
          metadata: true,
          highlights: true,
          created_at: true,
          updated_at: true,
        },
      },
    );
    return volunteerExps.map((vol) => ({
      id: vol.id,
      organization: vol.organization,
      role: vol.role,
      cause: vol.cause ?? undefined,
      start_date: vol.start_date ?? undefined,
      end_date: vol.end_date ?? undefined,
      description: vol.description ?? undefined,
      display_order: vol.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        vol.metadata,
        vol.id,
        'VolunteerExperience',
      ),
      highlights: vol.highlights ? [...vol.highlights] : undefined,
      created_at: vol.created_at,
      updated_at: vol.updated_at,
    }));
  }

  async getVolunteerExperienceItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<VolunteerExperienceItemDto | null> {
    this.logger.log(
      `Getting volunteer experience item ${itemId} for user ${auth0UserId}`,
    );
    const volunteerExp =
      await this.prisma.profileVolunteerExperience.findUnique({
        where: { id: itemId, auth0_user_id: auth0UserId },
        select: {
          id: true,
          organization: true,
          role: true,
          cause: true,
          start_date: true,
          end_date: true,
          description: true,
          display_order: true,
          metadata: true,
          highlights: true,
          created_at: true,
          updated_at: true,
        },
      });
    if (!volunteerExp) {
      this.logger.warn(
        `Volunteer experience item ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(`Volunteer experience item not found.`);
    }
    return {
      id: volunteerExp.id,
      organization: volunteerExp.organization,
      role: volunteerExp.role,
      cause: volunteerExp.cause ?? undefined,
      start_date: volunteerExp.start_date ?? undefined,
      end_date: volunteerExp.end_date ?? undefined,
      description: volunteerExp.description ?? undefined,
      display_order: volunteerExp.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        volunteerExp.metadata,
        volunteerExp.id,
        'VolunteerExperience',
      ),
      highlights: volunteerExp.highlights
        ? [...volunteerExp.highlights]
        : undefined,
      created_at: volunteerExp.created_at,
      updated_at: volunteerExp.updated_at,
    };
  }

  async updateVolunteerExperienceItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateVolunteerExperienceItemDto,
  ): Promise<VolunteerExperienceItemDto> {
    this.logger.log(
      `Updating volunteer experience item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const existingItem =
      await this.prisma.profileVolunteerExperience.findUnique({
        where: { id: itemId, auth0_user_id: auth0UserId },
      });
    if (!existingItem) {
      this.logger.warn(
        `Volunteer experience item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Volunteer experience item not found or does not belong to user.`,
      );
    }

    const updatedVolunteerExp =
      await this.prisma.profileVolunteerExperience.update({
        where: { id: itemId },
        data: {
          organization: data.organization,
          role: data.role,
          cause: data.cause,
          start_date: data.start_date ? new Date(data.start_date) : undefined,
          end_date: data.end_date
            ? new Date(data.end_date)
            : data.end_date === null
              ? null
              : undefined,
          description: data.description,
          metadata:
            data.metadata === undefined
              ? undefined
              : data.metadata === null
                ? Prisma.JsonNull
                : (data.metadata as Prisma.InputJsonValue),
          highlights: data.highlights,
        },
        select: {
          id: true,
          organization: true,
          role: true,
          cause: true,
          start_date: true,
          end_date: true,
          description: true,
          display_order: true,
          metadata: true,
          highlights: true,
          created_at: true,
          updated_at: true,
        },
      });
    return {
      id: updatedVolunteerExp.id,
      organization: updatedVolunteerExp.organization,
      role: updatedVolunteerExp.role,
      cause: updatedVolunteerExp.cause ?? undefined,
      start_date: updatedVolunteerExp.start_date ?? undefined,
      end_date: updatedVolunteerExp.end_date ?? undefined,
      description: updatedVolunteerExp.description ?? undefined,
      display_order: updatedVolunteerExp.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        updatedVolunteerExp.metadata,
        updatedVolunteerExp.id,
        'VolunteerExperience',
      ),
      highlights: updatedVolunteerExp.highlights
        ? [...updatedVolunteerExp.highlights]
        : undefined,
      created_at: updatedVolunteerExp.created_at,
      updated_at: updatedVolunteerExp.updated_at,
    };
  }

  async deleteVolunteerExperienceItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting volunteer experience item ${itemId} for user ${auth0UserId}`,
    );
    const existingItem =
      await this.prisma.profileVolunteerExperience.findUnique({
        where: { id: itemId, auth0_user_id: auth0UserId },
      });
    if (!existingItem) {
      this.logger.warn(
        `Volunteer experience item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Volunteer experience item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileVolunteerExperience.delete({
      where: { id: itemId },
    });
  }
}
