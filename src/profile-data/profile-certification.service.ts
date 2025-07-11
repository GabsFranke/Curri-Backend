import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CertificationItemDto,
  CreateCertificationItemDto,
  UpdateCertificationItemDto,
} from './dto';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileCertificationService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/certification');
    this.logger.log('ProfileCertificationService initialized');
  }

  async addCertificationItem(
    auth0UserId: string,
    data: CreateCertificationItemDto,
  ): Promise<CertificationItemDto> {
    this.logger.log(
      `Adding certification item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding certification.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult = await this.prisma.profileCertification.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newCertification = await this.prisma.profileCertification.create({
      data: {
        auth0_user_id: auth0UserId,
        name: data.name,
        issuing_organization: data.issuing_organization,
        issue_date: data.issue_date ? new Date(data.issue_date) : null,
        expiration_date: data.expiration_date
          ? new Date(data.expiration_date)
          : null,
        credential_id: data.credential_id,
        credential_url: data.credential_url,
        display_order: nextDisplayOrder,
      },
    });
    return {
      id: newCertification.id,
      name: newCertification.name,
      issuing_organization: newCertification.issuing_organization,
      issue_date: newCertification.issue_date ?? undefined,
      expiration_date: newCertification.expiration_date ?? undefined,
      credential_id: newCertification.credential_id ?? undefined,
      credential_url: newCertification.credential_url ?? undefined,
      display_order: newCertification.display_order,
      created_at: newCertification.created_at,
      updated_at: newCertification.updated_at,
    };
  }

  async getCertificationItems(
    auth0UserId: string,
  ): Promise<CertificationItemDto[]> {
    this.logger.log(`Getting certification items for user ${auth0UserId}`);
    const certifications = await this.prisma.profileCertification.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return certifications.map((cert) => ({
      id: cert.id,
      name: cert.name,
      issuing_organization: cert.issuing_organization,
      issue_date: cert.issue_date ?? undefined,
      expiration_date: cert.expiration_date ?? undefined,
      credential_id: cert.credential_id ?? undefined,
      credential_url: cert.credential_url ?? undefined,
      display_order: cert.display_order,
      created_at: cert.created_at,
      updated_at: cert.updated_at,
    }));
  }

  async getCertificationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<CertificationItemDto | null> {
    this.logger.log(
      `Getting certification item ${itemId} for user ${auth0UserId}`,
    );
    const certification = await this.prisma.profileCertification.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!certification) {
      this.logger.warn(
        `Certification item ${itemId} not found for user ${auth0UserId}`,
      );
      // As per original method, it can return null if not found, not throwing NotFoundException directly here.
      // However, the controller calling this might throw. For consistency with other get single item methods,
      // it might be better to throw NotFoundException. But sticking to original for now.
      // Let's re-evaluate: The original getCertificationItem in ProfileDataService *does* throw NotFoundException.
      // So, we should maintain that behavior.
      throw new NotFoundException(`Certification item not found.`);
    }
    return {
      id: certification.id,
      name: certification.name,
      issuing_organization: certification.issuing_organization,
      issue_date: certification.issue_date ?? undefined,
      expiration_date: certification.expiration_date ?? undefined,
      credential_id: certification.credential_id ?? undefined,
      credential_url: certification.credential_url ?? undefined,
      display_order: certification.display_order,
      created_at: certification.created_at,
      updated_at: certification.updated_at,
    };
  }

  async updateCertificationItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateCertificationItemDto,
  ): Promise<CertificationItemDto> {
    this.logger.log(
      `Updating certification item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const existingItem = await this.prisma.profileCertification.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Certification item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Certification item not found or does not belong to user.`,
      );
    }

    const updatedCertification = await this.prisma.profileCertification.update({
      where: { id: itemId },
      data: {
        name: data.name,
        issuing_organization: data.issuing_organization,
        issue_date: data.issue_date ? new Date(data.issue_date) : undefined,
        expiration_date: data.expiration_date
          ? new Date(data.expiration_date)
          : data.expiration_date === null
            ? null
            : undefined,
        credential_id: data.credential_id,
        credential_url: data.credential_url,
        // display_order is not part of UpdateCertificationItemDto, so it's not updated here.
        // If display_order needs to be updatable, it should be added to the DTO.
      },
    });
    return {
      id: updatedCertification.id,
      name: updatedCertification.name,
      issuing_organization: updatedCertification.issuing_organization,
      issue_date: updatedCertification.issue_date ?? undefined,
      expiration_date: updatedCertification.expiration_date ?? undefined,
      credential_id: updatedCertification.credential_id ?? undefined,
      credential_url: updatedCertification.credential_url ?? undefined,
      display_order: updatedCertification.display_order,
      created_at: updatedCertification.created_at,
      updated_at: updatedCertification.updated_at,
    };
  }

  async deleteCertificationItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting certification item ${itemId} for user ${auth0UserId}`,
    );
    const existingItem = await this.prisma.profileCertification.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Certification item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Certification item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileCertification.delete({
      where: { id: itemId },
    });
  }
}
