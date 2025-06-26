import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { DetailedTemplateDto } from './dto/template.dto';
import { Template } from '@prisma/client';

@Injectable()
export class TemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async getTemplateById(templateId: string): Promise<DetailedTemplateDto> {
    const template: Template | null = await this.prisma.template.findUnique({
      where: { id: templateId },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    // Map Prisma model to DTO
    // This is a direct mapping for now, but could include transformations if needed
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      html_structure: template.html_structure,
      css_styles: template.css_styles,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
    };
  }
  async getAvailableTemplates(): Promise<DetailedTemplateDto[]> {
    const templates: Template[] = await this.prisma.template.findMany({
      orderBy: {
        name: 'asc',
      },
    });

    return templates.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      html_structure: template.html_structure,
      css_styles: template.css_styles,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
    }));
  }
}
