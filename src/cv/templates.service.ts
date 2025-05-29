import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Prisma, Template } from '@prisma/client';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  TemplateListItemDto,
  DetailedTemplateDto,
} from './dto/template.dto';

@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(private readonly prisma: PrismaService) {}

  async createTemplate(
    createTemplateDto: CreateTemplateDto,
  ): Promise<Template> {
    try {
      const template = await this.prisma.template.create({
        data: createTemplateDto,
      });
      this.logger.log(`Template created with ID: ${template.id}`);
      return template;
    } catch (error) {
      let errorMessage = 'Failed to create template.';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to create template: ${errorMessage}`,
        errorStack,
      );
      // TODO: Add more specific error handling for Prisma client errors if needed
      throw new InternalServerErrorException('Could not create template.');
    }
  }

  async getAllTemplates(): Promise<TemplateListItemDto[]> {
    try {
      const templates = await this.prisma.template.findMany({
        select: {
          id: true,
          name: true,
          description: true,
          preview_image_url: true,
          required_tier: true,
          // Exclude html_structure and css_styles for list view
        },
      });
      return templates;
    } catch (error) {
      let errorMessage = 'Failed to retrieve templates.';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to retrieve templates: ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException('Could not retrieve templates.');
    }
  }

  async getTemplateById(id: string): Promise<DetailedTemplateDto> {
    // Changed return type
    try {
      const template = await this.prisma.template.findUnique({
        where: { id },
      });

      if (!template) {
        this.logger.warn(`Template with ID "${id}" not found.`);
        throw new NotFoundException(`Template with ID "${id}" not found`);
      }
      // Ensure the returned object matches DetailedTemplateDto structure.
      // Prisma's Template model should be compatible.
      return template as DetailedTemplateDto;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      let errorMessage = `Could not retrieve template with ID "${id}".`;
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to retrieve template with ID "${id}": ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException(
        `Could not retrieve template with ID "${id}".`,
      );
    }
  }

  async updateTemplate(
    id: string,
    updateTemplateDto: UpdateTemplateDto,
  ): Promise<Template> {
    try {
      const updatedTemplate = await this.prisma.template.update({
        where: { id },
        data: updateTemplateDto,
      });
      this.logger.log(`Template updated with ID: ${updatedTemplate.id}`);
      return updatedTemplate;
    } catch (error) {
      // Handle Prisma's P2025 error for record not found during update
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException(
          `Template with ID "${id}" not found for update.`,
        );
      }
      let errorMessage = `Could not update template with ID "${id}".`;
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to update template with ID "${id}": ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException(
        `Could not update template with ID "${id}".`,
      );
    }
  }

  async deleteTemplate(id: string): Promise<Template> {
    try {
      const deletedTemplate = await this.prisma.template.delete({
        where: { id },
      });
      this.logger.log(`Template deleted with ID: ${id}`);
      return deletedTemplate;
    } catch (error) {
      // Handle Prisma's P2025 error for record not found during delete
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException(
          `Template with ID "${id}" not found for deletion.`,
        );
      }
      let errorMessage = `Could not delete template with ID "${id}".`;
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to delete template with ID "${id}": ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException(
        `Could not delete template with ID "${id}".`,
      );
    }
  }
}
