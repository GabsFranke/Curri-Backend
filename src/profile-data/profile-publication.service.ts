import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreatePublicationItemDto,
  PublicationItemDto,
  UpdatePublicationItemDto,
  HighlightItemDto,
} from './dto';
// Prisma is not directly used for types here, but PrismaService is.
import { Prisma } from '@prisma/client'; // Import Prisma for InputJsonValue

@Injectable()
export class ProfilePublicationService {
  private readonly logger = new Logger(ProfilePublicationService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService, // Added ConfigService injection
  ) {
    this.logger.log('ProfilePublicationService initialized');
  }

  // --- Publication Section CRUD ---

  async addPublicationItem(
    auth0UserId: string,
    data: CreatePublicationItemDto,
  ): Promise<PublicationItemDto> {
    this.logger.log(`Adding publication item for user ${auth0UserId}`, data);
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
        publication_date: data.publicationDate
          ? new Date(data.publicationDate)
          : null,
        url: data.url,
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
      id: newPublication.id,
      title: newPublication.title,
      publisher: newPublication.publisher ?? undefined,
      publicationDate: newPublication.publication_date ?? undefined,
      url: newPublication.url ?? undefined,
      description: newPublication.description ?? undefined,
      display_order: newPublication.display_order,
      metadata: newPublication.metadata ?? undefined,
      highlights: newPublication.highlights
        ? (newPublication.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: newPublication.created_at,
      updatedAt: newPublication.updated_at,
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
      publicationDate: pub.publication_date ?? undefined,
      url: pub.url ?? undefined,
      description: pub.description ?? undefined,
      display_order: pub.display_order,
      metadata: pub.metadata ?? undefined,
      highlights: pub.highlights
        ? (pub.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: pub.created_at,
      updatedAt: pub.updated_at,
    }));
  }

  async getPublicationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<PublicationItemDto | null> {
    // Return type includes null as per original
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
      publicationDate: publication.publication_date ?? undefined,
      url: publication.url ?? undefined,
      description: publication.description ?? undefined,
      display_order: publication.display_order,
      metadata: publication.metadata ?? undefined,
      highlights: publication.highlights
        ? (publication.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: publication.created_at,
      updatedAt: publication.updated_at,
    };
  }

  async updatePublicationItem(
    auth0UserId: string,
    itemId: string,
    data: UpdatePublicationItemDto,
  ): Promise<PublicationItemDto> {
    this.logger.log(
      `Updating publication item ${itemId} for user ${auth0UserId}`,
      data,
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

    const updateData: Prisma.ProfilePublicationUpdateInput = {
      title: data.title,
      publisher: data.publisher,
      publication_date: data.publicationDate
        ? new Date(data.publicationDate)
        : data.publicationDate === null
          ? null
          : undefined,
      url: data.url,
      description: data.description,
      // display_order is not part of UpdatePublicationItemDto, so it's not updated here
    };

    if (Object.prototype.hasOwnProperty.call(data, 'metadata')) {
      updateData.metadata =
        data.metadata === null
          ? Prisma.JsonNull
          : (data.metadata as Prisma.InputJsonValue);
    }
    // For highlights, we also need to handle undefined for no-update, and empty array as JsonNull
    if (Object.prototype.hasOwnProperty.call(data, 'highlights')) {
      if (
        data.highlights === null ||
        (Array.isArray(data.highlights) && data.highlights.length === 0)
      ) {
        updateData.highlights = Prisma.JsonNull;
      } else if (Array.isArray(data.highlights)) {
        updateData.highlights = data.highlights.map((h) => ({
          id: h.id,
          text: h.text,
          metadata: h.metadata ? { ...h.metadata } : undefined,
        })) as unknown as Prisma.JsonArray;
      } else {
        // This case implies data.highlights is something else (e.g. a non-null, non-array value if DTO is 'any')
        // Depending on strictness, could throw error or default to JsonNull
        updateData.highlights = Prisma.JsonNull;
      }
    }
    // If data.highlights is not present in data (i.e. undefined), updateData.highlights remains undefined, so Prisma won't update it.

    const updatedPublication = await this.prisma.profilePublication.update({
      where: { id: itemId },
      data: updateData,
    });
    return {
      id: updatedPublication.id,
      title: updatedPublication.title,
      publisher: updatedPublication.publisher ?? undefined,
      publicationDate: updatedPublication.publication_date ?? undefined,
      url: updatedPublication.url ?? undefined,
      description: updatedPublication.description ?? undefined,
      display_order: updatedPublication.display_order,
      metadata: updatedPublication.metadata ?? undefined,
      highlights: updatedPublication.highlights
        ? (updatedPublication.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: updatedPublication.created_at,
      updatedAt: updatedPublication.updated_at,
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
