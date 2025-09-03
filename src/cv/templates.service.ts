import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { DetailedTemplateDto } from './dto/template.dto';
import { Template } from '@prisma/client';
import { LoggerService } from '../logger/logger.service';

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
  }

  async getTemplateById(templateId: string): Promise<DetailedTemplateDto> {
    this.logger.log(`Fetching template with ID: ${templateId}`);
    const template: Template | null = await this.prisma.template.findUnique({
      where: { id: templateId },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    this.logger.log(`Found template: ${template.name}`);
    // Map Prisma model to DTO
    // This is a direct mapping for now, but could include transformations if needed
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      html_template: template.html_template,
      style_variables: template.style_variables as unknown as Record<
        string,
        unknown
      >,
      base_css: template.base_css,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
    };
  }
  async getAvailableTemplates(): Promise<DetailedTemplateDto[]> {
    this.logger.log('Fetching all available templates');
    const templates: Template[] = await this.prisma.template.findMany({
      orderBy: {
        name: 'asc',
      },
    });

    this.logger.log(`Found ${templates.length} templates`);
    return templates.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      html_template: template.html_template,
      style_variables: template.style_variables as unknown as Record<
        string,
        unknown
      >,
      base_css: template.base_css,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
    }));
  }
}
