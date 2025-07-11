import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreatePublicationItemDto,
  PublicationItemDto,
  UpdatePublicationItemDto,
} from './dto';
// Prisma is not directly used for types here, but PrismaService is.
import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfilePublicationService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/publication');
    this.logger.log('ProfilePublicationService initialized');
  }

  async addPublicationItem(
    auth0UserId: string,
    data: CreatePublicationItemDto,
  ): Promise<PublicationItemDto> {
    this.logger.log(
      `Adding publication item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding publication.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult = await this.prisma.profilePublication.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newPublication = await this.prisma.profilePublication.create({
      data: {
        auth0_user_id: auth0UserId,
        title: data.title,
        publisher: data.publisher,
        publication_date: data.publication_date
          ? new Date(data.publication_date)
          : null,
        url: data.url,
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
      id: newPublication.id,
      title: newPublication.title,
      publisher: newPublication.publisher ?? undefined,
      publication_date: newPublication.publication_date ?? undefined,
      url: newPublication.url ?? undefined,
      description: newPublication.description ?? undefined,
      display_order: newPublication.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        newPublication.metadata,
        newPublication.id,
        'Publication',
      ),
      highlights: newPublication.highlights
        ? [...newPublication.highlights]
        : undefined,
      created_at: newPublication.created_at,
      updated_at: newPublication.updated_at,
    };
  }

  async getPublicationItems(
    auth0UserId: string,
  ): Promise<PublicationItemDto[]> {
    this.logger.log(`Getting publication items for user ${auth0UserId}`);
    const publications = await this.prisma.profilePublication.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return publications.map((pub) => ({
      id: pub.id,
      title: pub.title,
      publisher: pub.publisher ?? undefined,
      publication_date: pub.publication_date ?? undefined,
      url: pub.url ?? undefined,
      description: pub.description ?? undefined,
      display_order: pub.display_order,
      metadata: mapPrismaJsonToDtoMetadata(pub.metadata, pub.id, 'Publication'),
      highlights: pub.highlights ? [...pub.highlights] : undefined,
      created_at: pub.created_at,
      updated_at: pub.updated_at,
    }));
  }

  async getPublicationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<PublicationItemDto | null> {
    this.logger.log(
      `Getting publication item ${itemId} for user ${auth0UserId}`,
    );
    const publication = await this.prisma.profilePublication.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!publication) {
      this.logger.warn(
        `Publication item ${itemId} not found for user ${auth0UserId}`,
      );
      return null;
    }
    return {
      id: publication.id,
      title: publication.title,
      publisher: publication.publisher ?? undefined,
      publication_date: publication.publication_date ?? undefined,
      url: publication.url ?? undefined,
      description: publication.description ?? undefined,
      display_order: publication.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        publication.metadata,
        publication.id,
        'Publication',
      ),
      highlights: publication.highlights
        ? [...publication.highlights]
        : undefined,
      created_at: publication.created_at,
      updated_at: publication.updated_at,
    };
  }

  async updatePublicationItem(
    auth0UserId: string,
    itemId: string,
    data: UpdatePublicationItemDto,
  ): Promise<PublicationItemDto> {
    this.logger.log(
      `Updating publication item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const existingItem = await this.prisma.profilePublication.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Publication item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Publication item not found or does not belong to user.`,
      );
    }

    const updated_ata: Prisma.ProfilePublicationUpdateInput = {
      title: data.title,
      publisher: data.publisher,
      publication_date: data.publication_date
        ? new Date(data.publication_date)
        : data.publication_date === null
          ? null
          : undefined,
      url: data.url,
      description: data.description,
    };

    if (Object.prototype.hasOwnProperty.call(data, 'metadata')) {
      updated_ata.metadata =
        data.metadata === null
          ? Prisma.JsonNull
          : (data.metadata as Prisma.InputJsonValue);
    }

    if (Object.prototype.hasOwnProperty.call(data, 'highlights')) {
      updated_ata.highlights = data.highlights;
    }

    const updatedPublication = await this.prisma.profilePublication.update({
      where: { id: itemId },
      data: updated_ata,
    });
    return {
      id: updatedPublication.id,
      title: updatedPublication.title,
      publisher: updatedPublication.publisher ?? undefined,
      publication_date: updatedPublication.publication_date ?? undefined,
      url: updatedPublication.url ?? undefined,
      description: updatedPublication.description ?? undefined,
      display_order: updatedPublication.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        updatedPublication.metadata,
        updatedPublication.id,
        'Publication',
      ),
      highlights: updatedPublication.highlights
        ? [...updatedPublication.highlights]
        : undefined,
      created_at: updatedPublication.created_at,
      updated_at: updatedPublication.updated_at,
    };
  }

  async deletePublicationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting publication item ${itemId} for user ${auth0UserId}`,
    );
    const existingItem = await this.prisma.profilePublication.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Publication item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Publication item not found or does not belong to user.`,
      );
    }
    await this.prisma.profilePublication.delete({
      where: { id: itemId },
    });
  }
}
