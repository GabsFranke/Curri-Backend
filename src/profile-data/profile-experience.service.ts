import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreateExperienceItemDto,
  UpdateExperienceItemDto,
  ExperienceItemDto,
} from './dto';

import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileExperienceService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/experience');
    this.logger.log('ProfileExperienceService initialized');
  }

  async addExperienceItem(
    auth0UserId: string,
    data: CreateExperienceItemDto,
  ): Promise<ExperienceItemDto> {
    this.logger.log(
      `Adding experience item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding experience.`,
      );
      throw new NotFoundException(`User not found.`);
    }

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
    });
    return {
      id: newExperience.id,
      job_title: newExperience.job_title,
      company_name: newExperience.company_name,
      location: newExperience.location ?? undefined,
      start_date: newExperience.start_date ?? undefined,
      end_date: newExperience.end_date ?? undefined,
      description: newExperience.description ?? undefined,
      display_order: newExperience.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        newExperience.metadata,
        newExperience.id,
        'Experience',
      ),
      highlights: newExperience.highlights
        ? [...newExperience.highlights]
        : undefined,
      created_at: newExperience.created_at,
      updated_at: newExperience.updated_at,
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
      start_date: exp.start_date ?? undefined,
      end_date: exp.end_date ?? undefined,
      description: exp.description ?? undefined,
      display_order: exp.display_order,
      metadata: mapPrismaJsonToDtoMetadata(exp.metadata, exp.id, 'Experience'),
      highlights: exp.highlights ? [...exp.highlights] : undefined,
      created_at: exp.created_at,
      updated_at: exp.updated_at,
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
      start_date: experience.start_date ?? undefined,
      end_date: experience.end_date ?? undefined,
      description: experience.description ?? undefined,
      display_order: experience.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        experience.metadata,
        experience.id,
        'Experience',
      ),
      highlights: experience.highlights
        ? [...experience.highlights]
        : undefined,
      created_at: experience.created_at,
      updated_at: experience.updated_at,
    };
  }

  async updateExperienceItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateExperienceItemDto,
  ): Promise<ExperienceItemDto> {
    this.logger.log(
      `Updating experience item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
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
        start_date: data.start_date ? new Date(data.start_date) : undefined,
        end_date: data.end_date
          ? new Date(data.end_date)
          : data.end_date === null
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
        highlights: data.highlights,
      },
    });
    return {
      id: updatedExperience.id,
      job_title: updatedExperience.job_title,
      company_name: updatedExperience.company_name,
      location: updatedExperience.location ?? undefined,
      start_date: updatedExperience.start_date ?? undefined,
      end_date: updatedExperience.end_date ?? undefined,
      description: updatedExperience.description ?? undefined,
      display_order: updatedExperience.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        updatedExperience.metadata,
        updatedExperience.id,
        'Experience',
      ),
      highlights: updatedExperience.highlights
        ? [...updatedExperience.highlights]
        : undefined,
      created_at: updatedExperience.created_at,
      updated_at: updatedExperience.updated_at,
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
