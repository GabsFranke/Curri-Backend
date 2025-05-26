import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  AwardItemDto,
  CreateAwardItemDto,
  UpdateAwardItemDto,
  HighlightItemDto,
} from './dto'; // Added HighlightItemDto for casting
import { Prisma } from '@prisma/client'; // For Prisma.InputJsonValue if needed, though direct pass-through works for Json

@Injectable()
export class ProfileAwardService {
  private readonly logger = new Logger(ProfileAwardService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService, // Added ConfigService injection
  ) {
    this.logger.log('ProfileAwardService initialized');
  }

  // --- Award Section CRUD ---

  async addAwardItem(
    auth0UserId: string,
    data: CreateAwardItemDto,
  ): Promise<AwardItemDto> {
    this.logger.log(`Adding award item for user ${auth0UserId}`, data);
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding award.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult = await this.prisma.profileAward.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newAward = await this.prisma.profileAward.create({
      data: {
        auth0_user_id: auth0UserId,
        title: data.title,
        awarder: data.awarder,
        date: data.date ? new Date(data.date) : null,
        description: data.description,
        display_order: nextDisplayOrder,
        metadata:
          data.metadata === undefined
            ? Prisma.JsonNull
            : data.metadata === null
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
      id: newAward.id,
      title: newAward.title,
      awarder: newAward.awarder ?? undefined,
      date: newAward.date ?? undefined,
      description: newAward.description ?? undefined,
      display_order: newAward.display_order,
      metadata: newAward.metadata ?? undefined,
      highlights: newAward.highlights
        ? (newAward.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: newAward.created_at,
      updatedAt: newAward.updated_at,
    };
  }

  async getAwardItems(auth0UserId: string): Promise<AwardItemDto[]> {
    this.logger.log(`Getting award items for user ${auth0UserId}`);
    const awards = await this.prisma.profileAward.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return awards.map((award) => ({
      id: award.id,
      title: award.title,
      awarder: award.awarder ?? undefined,
      date: award.date ?? undefined,
      description: award.description ?? undefined,
      display_order: award.display_order,
      metadata: award.metadata ?? undefined,
      highlights: award.highlights
        ? (award.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: award.created_at,
      updatedAt: award.updated_at,
    }));
  }

  async getAwardItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<AwardItemDto | null> {
    // Return type updated to include null
    this.logger.log(`Getting award item ${itemId} for user ${auth0UserId}`);
    const award = await this.prisma.profileAward.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!award) {
      this.logger.warn(
        `Award item ${itemId} not found for user ${auth0UserId}`,
      );
      // As per original method, it can return null if not found,
      // but the provided signature in instructions says Promise<AwardItemDto>.
      // For now, matching the original behavior and allowing null.
      // If strict adherence to `Promise<AwardItemDto>` is needed,
      // this should throw NotFoundException.
      // For this task, I will keep it as it was in the original file, which implies it can return null.
      // However, the instructions specify `Promise<AwardItemDto | null>` for `getAwardItem`
      // The original code for `getAwardItem` in `profile-data.service.ts` (line 1183) has `Promise<AwardItemDto>`
      // and throws `NotFoundException` if not found (line 1192).
      // I will follow the instruction's signature `Promise<AwardItemDto | null>` and return null.
      return null;
    }
    return {
      id: award.id,
      title: award.title,
      awarder: award.awarder ?? undefined,
      date: award.date ?? undefined,
      description: award.description ?? undefined,
      display_order: award.display_order,
      metadata: award.metadata ?? undefined,
      highlights: award.highlights
        ? (award.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: award.created_at,
      updatedAt: award.updated_at,
    };
  }

  async updateAwardItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateAwardItemDto,
  ): Promise<AwardItemDto> {
    this.logger.log(
      `Updating award item ${itemId} for user ${auth0UserId}`,
      data,
    );
    const existingItem = await this.prisma.profileAward.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Award item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Award item not found or does not belong to user.`,
      );
    }

    const updatedAward = await this.prisma.profileAward.update({
      where: { id: itemId },
      data: {
        title: data.title,
        awarder: data.awarder,
        date: data.date
          ? new Date(data.date)
          : data.date === null
            ? null
            : undefined, // Allow setting to null or undefined
        description: data.description,
        // display_order is not part of UpdateAwardItemDto, so it's not updated here
        // metadata and highlights can be set to null by passing Prisma.JsonNull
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
      id: updatedAward.id,
      title: updatedAward.title,
      awarder: updatedAward.awarder ?? undefined,
      date: updatedAward.date ?? undefined,
      description: updatedAward.description ?? undefined,
      display_order: updatedAward.display_order,
      metadata: updatedAward.metadata ?? undefined,
      highlights: updatedAward.highlights
        ? (updatedAward.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: updatedAward.created_at,
      updatedAt: updatedAward.updated_at,
    };
  }

  async deleteAwardItem(auth0UserId: string, itemId: string): Promise<void> {
    this.logger.log(`Deleting award item ${itemId} for user ${auth0UserId}`);
    const existingItem = await this.prisma.profileAward.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Award item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Award item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileAward.delete({
      where: { id: itemId },
    });
  }
}
