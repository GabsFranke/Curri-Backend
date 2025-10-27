import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { CvApplication } from '@prisma/client';
import { CreateCvApplicationDto, UpdateCvApplicationDto } from './dto/cv.dto';
import { LoggerService } from '../logger/logger.service';

@Injectable()
export class CvApplicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv-application');
  }

  /**
   * Verify CV ownership before any operation
   * @throws NotFoundException if CV not found or unauthorized
   */
  private async verifyCvOwnership(
    auth0UserId: string,
    cvId: string,
  ): Promise<void> {
    this.logger.log(
      `Verifying CV ownership for CV ID: ${cvId} and user ${auth0UserId}`,
    );

    const cv = await this.prisma.cvMetadata.findUnique({
      where: {
        id: cvId,
        auth0_user_id: auth0UserId,
      },
      select: {
        id: true,
      },
    });

    if (!cv) {
      throw new NotFoundException(
        `CV with ID "${cvId}" not found or you do not have access to it.`,
      );
    }
  }

  /**
   * Create a new application and increment CV's application_count
   */
  async createApplication(
    auth0UserId: string,
    cvId: string,
    dto: CreateCvApplicationDto,
  ): Promise<CvApplication> {
    this.logger.log(
      `Creating application for CV ID: ${cvId} and user ${auth0UserId}`,
    );

    try {
      // Verify CV ownership first
      await this.verifyCvOwnership(auth0UserId, cvId);

      // Use transaction to create application and increment counter atomically
      const result = await this.prisma.$transaction(async (tx) => {
        // Create the application
        const application = await tx.cvApplication.create({
          data: {
            cv_metadata_id: cvId,
            company_name: dto.company_name,
            job_title: dto.job_title,
            application_date: new Date(dto.application_date),
            status: dto.status || 'Applied',
            notes: dto.notes,
            application_url: dto.application_url,
            contact_person: dto.contact_person,
            follow_up_date: dto.follow_up_date
              ? new Date(dto.follow_up_date)
              : null,
            priority: dto.priority,
            source: dto.source,
          },
        });

        // Atomically increment application_count
        await tx.cvMetadata.update({
          where: { id: cvId },
          data: {
            application_count: {
              increment: 1,
            },
          },
        });

        return application;
      });

      this.logger.log(
        `Successfully created application with ID: ${result.id} for CV ${cvId}`,
      );
      return result;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      this.logger.error(
        `Error creating application for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'An unexpected error occurred while creating the application.',
      );
    }
  }

  /**
   * Get all applications for a specific CV
   */
  async listApplications(
    auth0UserId: string,
    cvId: string,
  ): Promise<CvApplication[]> {
    this.logger.log(
      `Listing applications for CV ID: ${cvId} and user ${auth0UserId}`,
    );

    try {
      // Verify CV ownership first
      await this.verifyCvOwnership(auth0UserId, cvId);

      // Fetch all applications ordered by application_date descending
      const applications = await this.prisma.cvApplication.findMany({
        where: {
          cv_metadata_id: cvId,
        },
        orderBy: {
          application_date: 'desc',
        },
      });

      this.logger.log(
        `Found ${applications.length} applications for CV ${cvId}`,
      );
      return applications;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      this.logger.error(
        `Error listing applications for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'An unexpected error occurred while listing applications.',
      );
    }
  }

  /**
   * Update an existing application
   */
  async updateApplication(
    auth0UserId: string,
    cvId: string,
    applicationId: string,
    dto: UpdateCvApplicationDto,
  ): Promise<CvApplication> {
    this.logger.log(
      `Updating application ${applicationId} for CV ID: ${cvId} and user ${auth0UserId}`,
    );

    try {
      // Verify application exists, belongs to the CV, and user owns the CV in a single query
      const existingApplication = await this.prisma.cvApplication.findFirst({
        where: {
          id: applicationId,
          cv_metadata_id: cvId,
          cv_metadata: {
            auth0_user_id: auth0UserId,
          },
        },
        select: {
          id: true,
        },
      });

      if (!existingApplication) {
        throw new NotFoundException(
          `Application with ID "${applicationId}" not found or you do not have access to it.`,
        );
      }

      // Prepare update data by removing undefined properties
      const updateData: Record<string, unknown> = { ...dto };

      // Remove undefined properties to avoid overwriting with null
      Object.keys(updateData).forEach((key) => {
        if (updateData[key] === undefined) {
          delete updateData[key];
        }
      });

      // Transform date fields if present
      if (updateData.application_date) {
        updateData.application_date = new Date(
          updateData.application_date as string,
        );
      }
      if (updateData.follow_up_date) {
        updateData.follow_up_date = updateData.follow_up_date
          ? new Date(updateData.follow_up_date as string)
          : null;
      }

      // Update the application
      const updatedApplication = await this.prisma.cvApplication.update({
        where: {
          id: applicationId,
        },
        data: updateData,
      });

      this.logger.log(
        `Successfully updated application ${applicationId} for CV ${cvId}`,
      );
      return updatedApplication;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      this.logger.error(
        `Error updating application ${applicationId} for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'An unexpected error occurred while updating the application.',
      );
    }
  }

  /**
   * Delete an application and decrement CV's application_count
   */
  async deleteApplication(
    auth0UserId: string,
    cvId: string,
    applicationId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting application ${applicationId} for CV ID: ${cvId} and user ${auth0UserId}`,
    );

    try {
      // Verify application exists, belongs to the CV, and user owns the CV in a single query
      const existingApplication = await this.prisma.cvApplication.findFirst({
        where: {
          id: applicationId,
          cv_metadata_id: cvId,
          cv_metadata: {
            auth0_user_id: auth0UserId,
          },
        },
        select: {
          id: true,
        },
      });

      if (!existingApplication) {
        throw new NotFoundException(
          `Application with ID "${applicationId}" not found or you do not have access to it.`,
        );
      }

      // Use transaction to delete application and decrement counter atomically
      await this.prisma.$transaction(async (tx) => {
        // Delete the application
        await tx.cvApplication.delete({
          where: {
            id: applicationId,
          },
        });

        // Atomically decrement application_count
        await tx.cvMetadata.update({
          where: { id: cvId },
          data: {
            application_count: {
              decrement: 1,
            },
          },
        });
      });

      this.logger.log(
        `Successfully deleted application ${applicationId} for CV ${cvId}`,
      );
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      this.logger.error(
        `Error deleting application ${applicationId} for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'An unexpected error occurred while deleting the application.',
      );
    }
  }
}
