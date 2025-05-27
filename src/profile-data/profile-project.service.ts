import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  CreateProjectItemDto,
  UpdateProjectItemDto,
  ProjectItemDto,
  HighlightItemDto,
} from './dto';
import { Prisma } from '@prisma/client';

@Injectable()
export class ProfileProjectService {
  private readonly logger = new Logger(ProfileProjectService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {
    this.logger.log('ProfileProjectService initialized');
  }

  async addProjectItem(
    auth0UserId: string,
    data: CreateProjectItemDto,
  ): Promise<ProjectItemDto> {
    this.logger.log(`Adding project item for user ${auth0UserId}`, data);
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
        project_name: data.projectName,
        role: data.role,
        project_url: data.projectUrl,
        description: data.description,
        display_order: nextDisplayOrder,
        metadata:
          data.metadata === undefined
            ? undefined
            : data.metadata === null
              ? Prisma.JsonNull
              : (data.metadata as Prisma.InputJsonValue),
        highlights:
          data.highlights === undefined
            ? undefined
            : data.highlights === null ||
                (Array.isArray(data.highlights) && data.highlights.length === 0)
              ? Prisma.JsonNull
              : (data.highlights.map((h) => ({
                  id: h.id,
                  text: h.text,
                  metadata: h.metadata ? { ...h.metadata } : undefined,
                })) as unknown as Prisma.JsonArray),
      },
    });
    return {
      id: newProject.id,
      projectName: newProject.project_name,
      role: newProject.role ?? undefined,
      projectUrl: newProject.project_url ?? undefined,
      description: newProject.description ?? undefined,
      display_order: newProject.display_order,
      metadata: newProject.metadata ?? undefined,
      highlights: newProject.highlights
        ? (newProject.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: newProject.created_at,
      updatedAt: newProject.updated_at,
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
      projectName: proj.project_name,
      role: proj.role ?? undefined,
      projectUrl: proj.project_url ?? undefined,
      description: proj.description ?? undefined,
      display_order: proj.display_order,
      metadata: proj.metadata ?? undefined,
      highlights: proj.highlights
        ? (proj.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: proj.created_at,
      updatedAt: proj.updated_at,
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
      projectName: project.project_name,
      role: project.role ?? undefined,
      projectUrl: project.project_url ?? undefined,
      description: project.description ?? undefined,
      display_order: project.display_order,
      metadata: project.metadata ?? undefined,
      highlights: project.highlights
        ? (project.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: project.created_at,
      updatedAt: project.updated_at,
    };
  }

  async updateProjectItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateProjectItemDto,
  ): Promise<ProjectItemDto> {
    this.logger.log(
      `Updating project item ${itemId} for user ${auth0UserId}`,
      data,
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
        project_name: data.projectName,
        role: data.role,
        project_url: data.projectUrl,
        description: data.description,
        metadata:
          data.metadata === undefined
            ? undefined
            : data.metadata === null
              ? Prisma.JsonNull
              : (data.metadata as Prisma.InputJsonValue),
        highlights:
          data.highlights === undefined
            ? undefined
            : data.highlights === null ||
                (Array.isArray(data.highlights) && data.highlights.length === 0)
              ? Prisma.JsonNull
              : (data.highlights.map((h) => ({
                  id: h.id,
                  text: h.text,
                  metadata: h.metadata ? { ...h.metadata } : undefined,
                })) as unknown as Prisma.JsonArray),
      },
    });
    return {
      id: updatedProject.id,
      projectName: updatedProject.project_name,
      role: updatedProject.role ?? undefined,
      projectUrl: updatedProject.project_url ?? undefined,
      description: updatedProject.description ?? undefined,
      display_order: updatedProject.display_order,
      metadata: updatedProject.metadata ?? undefined,
      highlights: updatedProject.highlights
        ? (updatedProject.highlights as unknown as HighlightItemDto[])
        : undefined,
      createdAt: updatedProject.created_at,
      updatedAt: updatedProject.updated_at,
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
