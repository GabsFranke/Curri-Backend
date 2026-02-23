import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateSectionService } from '../../../cv/template-section.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { GetSectionDtoSchema, GetSectionDto } from './dto/get-section.dto';
import { ForbiddenException } from '@nestjs/common';

export class GetSectionTool extends BaseTemplateDesignerTool {
  private templateSectionService: TemplateSectionService;

  constructor(
    templatesService: TemplatesService,
    templateSectionService: TemplateSectionService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_section',
      description:
        'Use this tool to retrieve the HTML content for a specific section of a template. Sections are individual content blocks (e.g., experience, skills, education) that are stored separately from the layout. Valid section names are: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages.',
      schema: GetSectionDtoSchema,
    });

    this.templateSectionService = templateSectionService;
  }

  protected async executeOperation(args: GetSectionDto): Promise<{
    template_id: string;
    section_name: string;
    html: string;
    message: string;
  }> {
    const { template_id, section_name } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // Get the section HTML
    const sectionHtml = await this.templateSectionService.getSection(
      template_id,
      section_name,
    );

    return {
      template_id: template.id,
      section_name,
      html: sectionHtml,
      message: `Successfully retrieved "${section_name}" section for template "${template.name}".`,
    };
  }
}
