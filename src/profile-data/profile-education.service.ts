import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '@prisma/client';
import {
  CreateEducationItemDto,
  UpdateEducationItemDto,
  EducationItemDto,
} from './dto';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileEducationService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/education');
    this.logger.log('ProfileEducationService initialized');
  }

  async addEducationItem(
    auth0UserId: string,
    data: CreateEducationItemDto,
  ): Promise<EducationItemDto> {
    this.logger.log(
      `Adding education item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding education.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult = await this.prisma.profileEducation.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newEducation = await this.prisma.profileEducation.create({
      data: {
        auth0_user_id: auth0UserId,
        institution_name: data.institution_name,
        degree_name: data.degree_name,
        field_of_study: data.field_of_study,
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
      id: newEducation.id,
      institution_name: newEducation.institution_name,
      degree_name: newEducation.degree_name ?? undefined,
      field_of_study: newEducation.field_of_study ?? undefined,
      start_date: newEducation.start_date ?? undefined,
      end_date: newEducation.end_date ?? undefined,

      description: newEducation.description ?? undefined,
      display_order: newEducation.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        newEducation.metadata,
        newEducation.id,
        'Education',
      ),
      highlights: newEducation.highlights
        ? [...newEducation.highlights]
        : undefined,
      created_at: newEducation.created_at,
      updated_at: newEducation.updated_at,
    };
  }

  async getEducationItems(auth0UserId: string): Promise<EducationItemDto[]> {
    this.logger.log(`Getting education items for user ${auth0UserId}`);
    const educations = await this.prisma.profileEducation.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return educations.map((edu) => ({
      id: edu.id,
      institution_name: edu.institution_name,
      degree_name: edu.degree_name ?? undefined,
      field_of_study: edu.field_of_study ?? undefined,
      start_date: edu.start_date ?? undefined,
      end_date: edu.end_date ?? undefined,

      description: edu.description ?? undefined,
      display_order: edu.display_order,
      metadata: mapPrismaJsonToDtoMetadata(edu.metadata, edu.id, 'Education'),
      highlights: edu.highlights ? [...edu.highlights] : undefined,
      created_at: edu.created_at,
      updated_at: edu.updated_at,
    }));
  }

  async getEducationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<EducationItemDto> {
    this.logger.log(`Getting education item ${itemId} for user ${auth0UserId}`);
    const education = await this.prisma.profileEducation.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!education) {
      this.logger.warn(
        `Education item ${itemId} not found for user ${auth0UserId}`,
      );

      throw new NotFoundException(`Education item not found.`);
    }
    return {
      id: education.id,
      institution_name: education.institution_name,
      degree_name: education.degree_name ?? undefined,
      field_of_study: education.field_of_study ?? undefined,
      start_date: education.start_date ?? undefined,
      end_date: education.end_date ?? undefined,

      description: education.description ?? undefined,
      display_order: education.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        education.metadata,
        education.id,
        'Education',
      ),
      highlights: education.highlights ? [...education.highlights] : undefined,
      created_at: education.created_at,
      updated_at: education.updated_at,
    };
  }

  async updateEducationItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateEducationItemDto,
  ): Promise<EducationItemDto> {
    this.logger.log(
      `Updating education item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const existingItem = await this.prisma.profileEducation.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Education item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Education item not found or does not belong to user.`,
      );
    }

    const updatedEducation = await this.prisma.profileEducation.update({
      where: { id: itemId },
      data: {
        institution_name: data.institution_name,
        degree_name: data.degree_name,
        field_of_study: data.field_of_study,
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
    });
    return {
      id: updatedEducation.id,
      institution_name: updatedEducation.institution_name,
      degree_name: updatedEducation.degree_name ?? undefined,
      field_of_study: updatedEducation.field_of_study ?? undefined,
      start_date: updatedEducation.start_date ?? undefined,
      end_date: updatedEducation.end_date ?? undefined,

      description: updatedEducation.description ?? undefined,
      display_order: updatedEducation.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        updatedEducation.metadata,
        updatedEducation.id,
        'Education',
      ),
      highlights: updatedEducation.highlights
        ? [...updatedEducation.highlights]
        : undefined,
      created_at: updatedEducation.created_at,
      updated_at: updatedEducation.updated_at,
    };
  }

  async deleteEducationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting education item ${itemId} for user ${auth0UserId}`,
    );
    const existingItem = await this.prisma.profileEducation.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Education item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Education item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileEducation.delete({
      where: { id: itemId },
    });
  }
}
