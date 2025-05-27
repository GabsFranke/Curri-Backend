import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreateVolunteerExperienceItemDto,
  UpdateVolunteerExperienceItemDto,
  VolunteerExperienceItemDto,
  HighlightItemDto,
} from './dto';
import { Prisma } from '@prisma/client';

@Injectable()
export class ProfileVolunteerExperienceService {
  private readonly logger = new Logger(ProfileVolunteerExperienceService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {
    this.logger.log('ProfileVolunteerExperienceService initialized');
  }

  async addVolunteerExperienceItem(
    auth0UserId: string,
    data: CreateVolunteerExperienceItemDto,
  ): Promise<VolunteerExperienceItemDto> {
    this.logger.log(
      `Adding volunteer experience item for user ${auth0UserId}`,
      data,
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
          start_date: data.startDate ? new Date(data.startDate) : null,
          end_date: data.endDate ? new Date(data.endDate) : null,
          description: data.description,
          display_order: nextDisplayOrder,
          metadata:
            data.metadata === undefined || data.metadata === null
              ? Prisma.JsonNull
              : (data.metadata as Prisma.InputJsonValue),
          highlights:
            data.highlights &&
            Array.isArray(data.highlights) &&
            data.highlights.length > 0
              ? (data.highlights.map((h) => ({
                  id: h.id,
                  text: h.text,
                  metadata: h.metadata ? { ...h.metadata } : undefined,
                })) as unknown as Prisma.JsonArray)
              : Prisma.JsonNull,
        },
      },
    );
    return {
      id: newVolunteerExp.id,
      organization: newVolunteerExp.organization,
      role: newVolunteerExp.role,
      cause: newVolunteerExp.cause ?? undefined,
      startDate: newVolunteerExp.start_date ?? undefined,
      endDate: newVolunteerExp.end_date ?? undefined,
      description: newVolunteerExp.description ?? undefined,
      display_order: newVolunteerExp.display_order,
      metadata: newVolunteerExp.metadata ?? undefined,
      highlights: newVolunteerExp.highlights
        ? (newVolunteerExp.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: newVolunteerExp.created_at,
      updatedAt: newVolunteerExp.updated_at,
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
      startDate: vol.start_date ?? undefined,
      endDate: vol.end_date ?? undefined,
      description: vol.description ?? undefined,
      display_order: vol.display_order,
      metadata: vol.metadata ?? undefined,
      highlights: vol.highlights
        ? (vol.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: vol.created_at,
      updatedAt: vol.updated_at,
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
      startDate: volunteerExp.start_date ?? undefined,
      endDate: volunteerExp.end_date ?? undefined,
      description: volunteerExp.description ?? undefined,
      display_order: volunteerExp.display_order,
      metadata: volunteerExp.metadata ?? undefined,
      highlights: volunteerExp.highlights
        ? (volunteerExp.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: volunteerExp.created_at,
      updatedAt: volunteerExp.updated_at,
    };
  }

  async updateVolunteerExperienceItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateVolunteerExperienceItemDto,
  ): Promise<VolunteerExperienceItemDto> {
    this.logger.log(
      `Updating volunteer experience item ${itemId} for user ${auth0UserId}`,
      data,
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
          start_date: data.startDate ? new Date(data.startDate) : undefined,
          end_date: data.endDate
            ? new Date(data.endDate)
            : data.endDate === null
              ? null
              : undefined,
          description: data.description,
          metadata:
            data.metadata === undefined
              ? undefined
              : data.metadata === null
                ? Prisma.JsonNull
                : (data.metadata as Prisma.InputJsonValue),
          highlights:
            data.highlights === undefined
              ? undefined
              : data.highlights === null ||
                  (Array.isArray(data.highlights) &&
                    data.highlights.length === 0)
                ? Prisma.JsonNull
                : (data.highlights.map((h) => ({
                    id: h.id,
                    text: h.text,
                    metadata: h.metadata ? { ...h.metadata } : undefined,
                  })) as unknown as Prisma.JsonArray),
          // display_order is not part of UpdateVolunteerExperienceItemDto, so it's not updated here.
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
      startDate: updatedVolunteerExp.start_date ?? undefined,
      endDate: updatedVolunteerExp.end_date ?? undefined,
      description: updatedVolunteerExp.description ?? undefined,
      display_order: updatedVolunteerExp.display_order,
      metadata: updatedVolunteerExp.metadata ?? undefined,
      highlights: updatedVolunteerExp.highlights
        ? (updatedVolunteerExp.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: updatedVolunteerExp.created_at,
      updatedAt: updatedVolunteerExp.updated_at,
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
