import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { CvMetadata, Prisma } from '@prisma/client';
// import * as Handlebars from 'handlebars'; // Will be needed in Phase 4

@Injectable()
export class CvService {
  constructor(private readonly prisma: PrismaService) {}

  async getCvPreviewContent(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Prisma.JsonValue | null> {
    const cvMetadata = await this.prisma.cvMetadata.findUnique({
      where: {
        id: cvId,
        auth0_user_id: auth0_user_id,
      },
      select: {
        preview_content: true,
      },
    });

    if (!cvMetadata) {
      throw new NotFoundException(
        `CV with ID "${cvId}" not found for this user.`,
      );
    }
    return cvMetadata.preview_content; // This is already JSONB, Prisma returns it as an object
  }

  async updateCvPreviewContent(
    auth0_user_id: string,
    cvId: string,
    cvContent: Prisma.JsonValue,
  ): Promise<CvMetadata> {
    try {
      // First, verify the CV exists and belongs to the user
      const existingCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id: auth0_user_id },
      });

      if (!existingCv) {
        throw new NotFoundException(
          `CV with ID "${cvId}" not found for this user. Cannot update preview content.`,
        );
      }

      const updatedCvMetadata = await this.prisma.cvMetadata.update({
        where: {
          id: cvId,
          // auth0_user_id: auth0_user_id, // Redundant check if existingCv check is done
        },
        data: {
          preview_content: cvContent === null ? Prisma.DbNull : cvContent,
          // status: CvStatus.PREVIEW_READY, // Consider updating status here or by agent
        },
      });
      return updatedCvMetadata;
    } catch (e: unknown) {
      const error = e as Error;
      if (e instanceof NotFoundException) {
        throw e;
      }
      // Log the error for debugging
      console.error(
        `Failed to update CV preview content for cvId ${cvId}:`,
        error.message, // Log message for better context
        error.stack,
      );
      throw new InternalServerErrorException(
        'Could not update CV preview content.',
      );
    }
  }

  async listUserCvIdentifiers(
    auth0_user_id: string,
  ): Promise<{ cvId: string; cvName: string | null; lastUpdated: Date }[]> {
    const cvs = await this.prisma.cvMetadata.findMany({
      where: {
        auth0_user_id: auth0_user_id,
      },
      select: {
        id: true,
        cv_name: true,
        updated_at: true,
      },
      orderBy: {
        updated_at: 'desc',
      },
    });

    return cvs.map((cv) => ({
      cvId: cv.id,
      cvName: cv.cv_name,
      lastUpdated: cv.updated_at,
    }));
  }

  // compileHtmlWithData will be added in Phase 4
  // async compileHtmlWithData(templateHtml: string, cvData: any): Promise<string> {
  //   // ... implementation from design doc ...
  // }
}
