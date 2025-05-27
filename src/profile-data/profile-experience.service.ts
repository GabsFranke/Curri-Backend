import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreateExperienceItemDto,
  UpdateExperienceItemDto,
  ExperienceItemDto,
  HighlightItemDto,
} from './dto';

import { Prisma } from '@prisma/client';

@Injectable()
export class ProfileExperienceService {
  private readonly logger = new Logger(ProfileExperienceService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService, // Added ConfigService injection
  ) {
    this.logger.log('ProfileExperienceService initialized');
  }

  async addExperienceItem(
    auth0UserId: string,
    data: CreateExperienceItemDto,
  ): Promise<ExperienceItemDto> {
    this.logger.log(`Adding experience item for user ${auth0UserId}`, data);
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding experience.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    // Determine the next display_order
    const maxOrderResult = await this.prisma.profileExperience.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newExperience = await this.prisma.profileExperience.create({
      data: {
        auth0_user_id: auth0UserId,
        job_title: data.job_title,
        company_name: data.company_name,
        location: data.location,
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
    });
    return {
      id: newExperience.id,
      job_title: newExperience.job_title,
      company_name: newExperience.company_name,
      location: newExperience.location ?? undefined,
      startDate: newExperience.start_date ?? undefined,
      endDate: newExperience.end_date ?? undefined,
      description: newExperience.description ?? undefined,
      display_order: newExperience.display_order,
      metadata: newExperience.metadata ?? undefined,
      highlights: newExperience.highlights
        ? (newExperience.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: newExperience.created_at,
      updatedAt: newExperience.updated_at,
    };
  }

  async getExperienceItems(auth0UserId: string): Promise<ExperienceItemDto[]> {
    this.logger.log(`Getting experience items for user ${auth0UserId}`);
    const experiences = await this.prisma.profileExperience.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return experiences.map((exp) => ({
      id: exp.id,
      job_title: exp.job_title,
      company_name: exp.company_name,
      location: exp.location ?? undefined,
      startDate: exp.start_date ?? undefined,
      endDate: exp.end_date ?? undefined,
      description: exp.description ?? undefined,
      display_order: exp.display_order,
      metadata: exp.metadata ?? undefined,
      highlights: exp.highlights
        ? (exp.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: exp.created_at,
      updatedAt: exp.updated_at,
    }));
  }

  async getExperienceItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<ExperienceItemDto | null> {
    this.logger.log(
      `Getting experience item ${itemId} for user ${auth0UserId}`,
    );
    const experience = await this.prisma.profileExperience.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!experience) {
      this.logger.warn(
        `Experience item ${itemId} not found for user ${auth0UserId}`,
      );
      return null;
    }
    return {
      id: experience.id,
      job_title: experience.job_title,
      company_name: experience.company_name,
      location: experience.location ?? undefined,
      startDate: experience.start_date ?? undefined,
      endDate: experience.end_date ?? undefined,
      description: experience.description ?? undefined,
      display_order: experience.display_order,
      metadata: experience.metadata ?? undefined,
      highlights: experience.highlights
        ? (experience.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: experience.created_at,
      updatedAt: experience.updated_at,
    };
  }

  async updateExperienceItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateExperienceItemDto,
  ): Promise<ExperienceItemDto> {
    this.logger.log(
      `Updating experience item ${itemId} for user ${auth0UserId}`,
      data,
    );
    const existingItem = await this.prisma.profileExperience.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Experience item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Experience item not found or does not belong to user.`,
      );
    }

    const updatedExperience = await this.prisma.profileExperience.update({
      where: { id: itemId },
      data: {
        job_title: data.job_title,
        company_name: data.company_name,
        location: data.location,
        start_date: data.startDate ? new Date(data.startDate) : undefined,
        end_date: data.endDate
          ? new Date(data.endDate)
          : data.endDate === null
            ? null
            : undefined,
        description: data.description,
        display_order: data.display_order,
        metadata:
          data.metadata === undefined
            ? undefined
            : data.metadata === null
              ? Prisma.JsonNull
              : (data.metadata as Prisma.InputJsonValue),
        highlights:
          data.highlights === undefined
            ? undefined // Don't update if undefined
            : data.highlights === null ||
                (Array.isArray(data.highlights) && data.highlights.length === 0)
              ? Prisma.JsonNull // Set to JSON null if DTO provides null or empty array
              : (data.highlights.map((h) => ({
                  // Otherwise, map the array
                  id: h.id,
                  text: h.text,
                  metadata: h.metadata ? { ...h.metadata } : undefined,
                })) as unknown as Prisma.JsonArray),
      },
    });
    return {
      id: updatedExperience.id,
      job_title: updatedExperience.job_title,
      company_name: updatedExperience.company_name,
      location: updatedExperience.location ?? undefined,
      startDate: updatedExperience.start_date ?? undefined,
      endDate: updatedExperience.end_date ?? undefined,
      description: updatedExperience.description ?? undefined,
      display_order: updatedExperience.display_order,
      metadata: updatedExperience.metadata ?? undefined,
      highlights: updatedExperience.highlights
        ? (updatedExperience.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: updatedExperience.created_at,
      updatedAt: updatedExperience.updated_at,
    };
  }

  async deleteExperienceItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting experience item ${itemId} for user ${auth0UserId}`,
    );
    const existingItem = await this.prisma.profileExperience.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Experience item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Experience item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileExperience.delete({
      where: { id: itemId },
    });
  }
}
