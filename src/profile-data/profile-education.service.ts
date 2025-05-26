import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '@prisma/client';
import {
  CreateEducationItemDto,
  UpdateEducationItemDto,
  EducationItemDto,
  HighlightItemDto, // Added for casting, though EducationItemDto already uses it
} from './dto';

@Injectable()
export class ProfileEducationService {
  private readonly logger = new Logger(ProfileEducationService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService, // Added ConfigService injection
  ) {
    this.logger.log('ProfileEducationService initialized');
  }

  // --- Education Section CRUD ---

  async addEducationItem(
    auth0UserId: string,
    data: CreateEducationItemDto,
  ): Promise<EducationItemDto> {
    this.logger.log(`Adding education item for user ${auth0UserId}`, data);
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
        field_of_study: data.fieldOfStudy,
        start_date: data.startDate ? new Date(data.startDate) : null,
        end_date: data.endDate ? new Date(data.endDate) : null,
        // grade: data.grade, // Grade not in Prisma model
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
      id: newEducation.id,
      institution_name: newEducation.institution_name,
      degree_name: newEducation.degree_name ?? undefined,
      fieldOfStudy: newEducation.field_of_study ?? undefined,
      startDate: newEducation.start_date ?? undefined,
      endDate: newEducation.end_date ?? undefined,
      // grade: newEducation.grade ?? undefined, // Grade not in Prisma model
      description: newEducation.description ?? undefined,
      display_order: newEducation.display_order,
      metadata: newEducation.metadata ?? undefined,
      highlights: newEducation.highlights
        ? (newEducation.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: newEducation.created_at,
      updatedAt: newEducation.updated_at,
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
      fieldOfStudy: edu.field_of_study ?? undefined,
      startDate: edu.start_date ?? undefined,
      endDate: edu.end_date ?? undefined,
      // grade: edu.grade ?? undefined, // Grade not in Prisma model
      description: edu.description ?? undefined,
      display_order: edu.display_order,
      metadata: edu.metadata ?? undefined,
      highlights: edu.highlights
        ? (edu.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: edu.created_at,
      updatedAt: edu.updated_at,
    }));
  }

  async getEducationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<EducationItemDto> {
    // Return type corrected to match original
    this.logger.log(`Getting education item ${itemId} for user ${auth0UserId}`);
    const education = await this.prisma.profileEducation.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!education) {
      this.logger.warn(
        `Education item ${itemId} not found for user ${auth0UserId}`,
      );
      // As per original method, it can return null if not found, so not throwing NotFoundException here.
      // However, the original getEducationItem in profile-data.service.ts *does* throw.
      // For consistency with the *original* method signature and behavior for *this specific method*,
      // we should throw NotFoundException if the goal is to exactly replicate.
      // The prompt says "Ensure the method signatures, DTOs, and return types remain identical"
      // The original `getEducationItem` in `profile-data.service.ts` (lines 545-572) *does* throw NotFoundException
      // and its return type is `Promise<EducationItemDto>`, not `Promise<EducationItemDto | null>`.
      // Reverting to throw NotFoundException and non-nullable return type.
      throw new NotFoundException(`Education item not found.`);
    }
    return {
      id: education.id,
      institution_name: education.institution_name,
      degree_name: education.degree_name ?? undefined,
      fieldOfStudy: education.field_of_study ?? undefined,
      startDate: education.start_date ?? undefined,
      endDate: education.end_date ?? undefined,
      // grade: education.grade ?? undefined, // Grade not in Prisma model
      description: education.description ?? undefined,
      display_order: education.display_order,
      metadata: education.metadata ?? undefined,
      highlights: education.highlights
        ? (education.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: education.created_at,
      updatedAt: education.updated_at,
    };
  }

  async updateEducationItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateEducationItemDto,
  ): Promise<EducationItemDto> {
    this.logger.log(
      `Updating education item ${itemId} for user ${auth0UserId}`,
      data,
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
        field_of_study: data.fieldOfStudy,
        start_date: data.startDate ? new Date(data.startDate) : undefined,
        end_date: data.endDate
          ? new Date(data.endDate)
          : data.endDate === null
            ? null
            : undefined,
        // grade: data.grade, // Grade not in Prisma model
        description: data.description,
        // display_order is not part of UpdateEducationItemDto, so it's not updated here.
        // If it needs to be updatable, it should be added to the DTO and this data object.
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
      id: updatedEducation.id,
      institution_name: updatedEducation.institution_name,
      degree_name: updatedEducation.degree_name ?? undefined,
      fieldOfStudy: updatedEducation.field_of_study ?? undefined,
      startDate: updatedEducation.start_date ?? undefined,
      endDate: updatedEducation.end_date ?? undefined,
      // grade: updatedEducation.grade ?? undefined, // Grade not in Prisma model
      description: updatedEducation.description ?? undefined,
      display_order: updatedEducation.display_order,
      metadata: updatedEducation.metadata ?? undefined,
      highlights: updatedEducation.highlights
        ? (updatedEducation.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: updatedEducation.created_at,
      updatedAt: updatedEducation.updated_at,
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
