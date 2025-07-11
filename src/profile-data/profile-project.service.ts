import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreateProjectItemDto,
  UpdateProjectItemDto,
  ProjectItemDto,
} from './dto';
import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileProjectService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/project');
    this.logger.log('ProfileProjectService initialized');
  }

  async addProjectItem(
    auth0UserId: string,
    data: CreateProjectItemDto,
  ): Promise<ProjectItemDto> {
    this.logger.log(
      `Adding project item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding project.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult = await this.prisma.profileProject.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newProject = await this.prisma.profileProject.create({
      data: {
        auth0_user_id: auth0UserId,
        project_name: data.project_name,
        role: data.role,
        project_url: data.project_url,
        description: data.description,
        display_order: nextDisplayOrder,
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
      id: newProject.id,
      project_name: newProject.project_name,
      role: newProject.role ?? undefined,
      project_url: newProject.project_url ?? undefined,
      description: newProject.description ?? undefined,
      display_order: newProject.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        newProject.metadata,
        newProject.id,
        'Project',
      ),
      highlights: newProject.highlights
        ? [...newProject.highlights]
        : undefined,
      created_at: newProject.created_at,
      updated_at: newProject.updated_at,
    };
  }

  async getProjectItems(auth0UserId: string): Promise<ProjectItemDto[]> {
    this.logger.log(`Getting project items for user ${auth0UserId}`);
    const projects = await this.prisma.profileProject.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return projects.map((proj) => ({
      id: proj.id,
      project_name: proj.project_name,
      role: proj.role ?? undefined,
      project_url: proj.project_url ?? undefined,
      description: proj.description ?? undefined,
      display_order: proj.display_order,
      metadata: mapPrismaJsonToDtoMetadata(proj.metadata, proj.id, 'Project'),
      highlights: proj.highlights ? [...proj.highlights] : undefined,
      created_at: proj.created_at,
      updated_at: proj.updated_at,
    }));
  }

  async getProjectItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<ProjectItemDto | null> {
    this.logger.log(`Getting project item ${itemId} for user ${auth0UserId}`);
    const project = await this.prisma.profileProject.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!project) {
      this.logger.warn(
        `Project item ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(`Project item not found.`);
    }
    return {
      id: project.id,
      project_name: project.project_name,
      role: project.role ?? undefined,
      project_url: project.project_url ?? undefined,
      description: project.description ?? undefined,
      display_order: project.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        project.metadata,
        project.id,
        'Project',
      ),
      highlights: project.highlights ? [...project.highlights] : undefined,
      created_at: project.created_at,
      updated_at: project.updated_at,
    };
  }

  async updateProjectItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateProjectItemDto,
  ): Promise<ProjectItemDto> {
    this.logger.log(
      `Updating project item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const existingItem = await this.prisma.profileProject.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Project item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Project item not found or does not belong to user.`,
      );
    }

    const updatedProject = await this.prisma.profileProject.update({
      where: { id: itemId },
      data: {
        project_name: data.project_name,
        role: data.role,
        project_url: data.project_url,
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
      id: updatedProject.id,
      project_name: updatedProject.project_name,
      role: updatedProject.role ?? undefined,
      project_url: updatedProject.project_url ?? undefined,
      description: updatedProject.description ?? undefined,
      display_order: updatedProject.display_order,
      metadata: mapPrismaJsonToDtoMetadata(
        updatedProject.metadata,
        updatedProject.id,
        'Project',
      ),
      highlights: updatedProject.highlights
        ? [...updatedProject.highlights]
        : undefined,
      created_at: updatedProject.created_at,
      updated_at: updatedProject.updated_at,
    };
  }

  async deleteProjectItem(auth0UserId: string, itemId: string): Promise<void> {
    this.logger.log(`Deleting project item ${itemId} for user ${auth0UserId}`);
    const existingItem = await this.prisma.profileProject.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Project item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Project item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileProject.delete({
      where: { id: itemId },
    });
  }
}
