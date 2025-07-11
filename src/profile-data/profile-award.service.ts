import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { AwardItemDto, CreateAwardItemDto, UpdateAwardItemDto } from './dto';
import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileAwardService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/award');
    this.logger.log('ProfileAwardService initialized');
  }

  // --- Award Section CRUD ---

  async addAwardItem(
    auth0UserId: string,
    data: CreateAwardItemDto,
  ): Promise<AwardItemDto> {
    this.logger.log(
      `Adding award item for user ${auth0UserId}, data: ${JSON.stringify(data)}`,
    );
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
        highlights: data.highlights,
      },
    });
    return {
      id: newAward.id,
      title: newAward.title,
      awarder: newAward.awarder ?? undefined,
      date: newAward.date ?? undefined,
      description: newAward.description ?? undefined,
      display_order: newAward.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        newAward.metadata,
        newAward.id,
        'Award',
      ),
      highlights: newAward.highlights ? [...newAward.highlights] : undefined,
      created_at: newAward.created_at,
      updated_at: newAward.updated_at,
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
      metadata: mapPrismaJsonToDtoMetadata(award.metadata, award.id, 'Award'),
      highlights: award.highlights ? [...award.highlights] : undefined,
      created_at: award.created_at,
      updated_at: award.updated_at,
    }));
  }

  async getAwardItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<AwardItemDto | null> {
    this.logger.log(`Getting award item ${itemId} for user ${auth0UserId}`);
    const award = await this.prisma.profileAward.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!award) {
      this.logger.warn(
        `Award item ${itemId} not found for user ${auth0UserId}`,
      );
      return null;
    }
    return {
      id: award.id,
      title: award.title,
      awarder: award.awarder ?? undefined,
      date: award.date ?? undefined,
      description: award.description ?? undefined,
      display_order: award.display_order,
      metadata: mapPrismaJsonToDtoMetadata(award.metadata, award.id, 'Award'),
      highlights: award.highlights ? [...award.highlights] : undefined,
      created_at: award.created_at,
      updated_at: award.updated_at,
    };
  }

  async updateAwardItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateAwardItemDto,
  ): Promise<AwardItemDto> {
    this.logger.log(
      `Updating award item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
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
      id: updatedAward.id,
      title: updatedAward.title,
      awarder: updatedAward.awarder ?? undefined,
      date: updatedAward.date ?? undefined,
      description: updatedAward.description ?? undefined,
      display_order: updatedAward.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        updatedAward.metadata,
        updatedAward.id,
        'Award',
      ),
      highlights: updatedAward.highlights
        ? [...updatedAward.highlights]
        : undefined,
      created_at: updatedAward.created_at,
      updated_at: updatedAward.updated_at,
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
