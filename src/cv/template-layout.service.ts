import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import {
  LayoutValidationService,
  ValidationResult,
} from './layout-validation.service';

/**
 * Service for managing template layouts in the new template architecture.
 * Handles CRUD operations for the layout layer (structural container with section placeholders).
 */
@Injectable()
export class TemplateLayoutService {
  /**
   * Default layout HTML with all 10 required section placeholders
   */
  private readonly DEFAULT_LAYOUT = `
<div class="cv-container">
  {{#> section "about_me"}}{{/section}}
  {{#> section "summary"}}{{/section}}
  {{#> section "experience"}}{{/section}}
  {{#> section "education"}}{{/section}}
  {{#> section "projects"}}{{/section}}
  {{#> section "skills"}}{{/section}}
  {{#> section "certifications"}}{{/section}}
  {{#> section "awards"}}{{/section}}
  {{#> section "publications"}}{{/section}}
  {{#> section "volunteer_experience"}}{{/section}}
  {{#> section "languages"}}{{/section}}
</div>
`.trim();

  constructor(
    private readonly prisma: PrismaService,
    private readonly layoutValidationService: LayoutValidationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv/TemplateLayoutService');
  }

  /**
   * Get the layout HTML for a template.
   *
   * @param templateId The ID of the template
   * @returns The layout HTML string
   * @throws NotFoundException if template doesn't exist
   */
  async getLayout(templateId: string): Promise<string> {
    this.logger.log(`Getting layout for template: ${templateId}`);

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { layout_html: true },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    this.logger.log(`Retrieved layout for template: ${templateId}`);
    return template.layout_html;
  }

  /**
   * Set the layout HTML for a template.
   * Validates the layout before storing.
   *
   * @param templateId The ID of the template
   * @param html The layout HTML to set
   * @param userId The ID of the user making the request
   * @returns ValidationResult indicating success or validation errors
   * @throws NotFoundException if template doesn't exist
   * @throws ForbiddenException if user doesn't own the template
   * @throws BadRequestException if validation fails
   */
  async setLayout(
    templateId: string,
    html: string,
    userId: string,
  ): Promise<ValidationResult> {
    this.logger.log(`Setting layout for template: ${templateId}`);

    // Check template exists and user owns it
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, is_public: true },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    // Check ownership
    if (template.auth0_user_id !== userId) {
      this.logger.warn(
        `User ${userId} attempted to modify template ${templateId} owned by ${template.auth0_user_id}`,
      );
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      this.logger.warn(
        `User ${userId} attempted to modify public template ${templateId}`,
      );
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    // Validate layout
    const validationResult = this.layoutValidationService.validateLayout(html);

    if (!validationResult.isValid) {
      this.logger.warn(
        `Layout validation failed for template ${templateId}: ${validationResult.errors.join(', ')}`,
      );
      const formattedErrors = validationResult.errors
        .map((error, index) => `${index + 1}. ${error}`)
        .join('\n');
      throw new BadRequestException(
        `Layout validation failed:\n\n${formattedErrors}\n\nFix these issues and try again.`,
      );
    }

    // Update layout_html
    await this.prisma.template.update({
      where: { id: templateId },
      data: { layout_html: html },
    });

    this.logger.log(`Successfully set layout for template: ${templateId}`);
    return validationResult;
  }

  /**
   * Delete the layout for a template (reset to default).
   * Resets layout_html to the default structure with all 10 section placeholders.
   *
   * @param templateId The ID of the template
   * @param userId The ID of the user making the request
   * @throws NotFoundException if template doesn't exist
   * @throws ForbiddenException if user doesn't own the template
   */
  async deleteLayout(templateId: string, userId: string): Promise<void> {
    this.logger.log(`Deleting layout for template: ${templateId}`);

    // Check template exists and user owns it
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, is_public: true },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    // Check ownership
    if (template.auth0_user_id !== userId) {
      this.logger.warn(
        `User ${userId} attempted to delete layout for template ${templateId} owned by ${template.auth0_user_id}`,
      );
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      this.logger.warn(
        `User ${userId} attempted to modify public template ${templateId}`,
      );
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    // Reset to default layout
    await this.prisma.template.update({
      where: { id: templateId },
      data: { layout_html: this.DEFAULT_LAYOUT },
    });

    this.logger.log(
      `Successfully reset layout to default for template: ${templateId}`,
    );
  }

  /**
   * Get the default layout HTML with all section placeholders.
   * Useful for initializing new templates.
   *
   * @returns The default layout HTML string
   */
  getDefaultLayout(): string {
    return this.DEFAULT_LAYOUT;
  }
}
