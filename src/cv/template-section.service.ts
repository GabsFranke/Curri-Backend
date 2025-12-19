import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { AutoFixService, AutoFixResult } from './auto-fix.service';
import {
  SectionValidationService,
  ValidationResult,
} from './section-validation.service';

/**
 * Result of a section set operation including auto-fixes and validation
 */
export interface SectionResult {
  success: boolean;
  errors: string[];
  appliedFixes: string[];
  warnings: string[];
}

/**
 * Status information for a section
 */
export interface SectionStatus {
  name: string;
  filled: boolean;
  hasCustomCss: boolean;
  type: 'array' | 'singleton';
}

/**
 * Service for managing template sections in the new template architecture.
 * Handles CRUD operations for individual sections with auto-fix and validation.
 */
@Injectable()
export class TemplateSectionService {
  /**
   * All 11 required section names
   */
  private readonly SECTION_NAMES = [
    'about_me',
    'summary',
    'experience',
    'education',
    'projects',
    'skills',
    'certifications',
    'awards',
    'publications',
    'volunteer_experience',
    'languages',
  ];

  /**
   * Section types mapping
   */
  private readonly SECTION_TYPES: Record<string, 'array' | 'singleton'> = {
    about_me: 'singleton',
    summary: 'singleton',
    experience: 'array',
    education: 'array',
    projects: 'array',
    skills: 'singleton',
    certifications: 'array',
    awards: 'array',
    publications: 'array',
    volunteer_experience: 'array',
    languages: 'singleton',
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly autoFixService: AutoFixService,
    private readonly sectionValidationService: SectionValidationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv/TemplateSectionService');
  }

  /**
   * Get the HTML content for a specific section.
   *
   * @param templateId The ID of the template
   * @param sectionName The name of the section
   * @returns The section HTML string (empty string if section not set)
   * @throws NotFoundException if template doesn't exist
   * @throws BadRequestException if section name is invalid
   */
  async getSection(templateId: string, sectionName: string): Promise<string> {
    this.logger.log(
      `Getting section "${sectionName}" for template: ${templateId}`,
    );

    // Validate section name
    if (!this.SECTION_NAMES.includes(sectionName)) {
      throw new BadRequestException(
        `Invalid section name: ${sectionName}. Valid sections are: ${this.SECTION_NAMES.join(', ')}`,
      );
    }

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { sections: true },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    // Parse sections JSON
    const sections = template.sections as Record<string, string>;
    const sectionHtml = sections[sectionName] || '';

    this.logger.log(
      `Retrieved section "${sectionName}" for template: ${templateId} (${sectionHtml.length} chars)`,
    );
    return sectionHtml;
  }

  /**
   * Set the HTML content for a specific section.
   * Applies auto-fixes, validates, and stores the section.
   *
   * @param templateId The ID of the template
   * @param sectionName The name of the section
   * @param html The section HTML to set
   * @param userId The ID of the user making the request
   * @returns SectionResult with applied fixes and any errors
   * @throws NotFoundException if template doesn't exist
   * @throws ForbiddenException if user doesn't own the template
   * @throws BadRequestException if validation fails
   */
  async setSection(
    templateId: string,
    sectionName: string,
    html: string,
    userId: string,
  ): Promise<SectionResult> {
    this.logger.log(
      `Setting section "${sectionName}" for template: ${templateId}`,
    );

    // Validate section name
    if (!this.SECTION_NAMES.includes(sectionName)) {
      throw new BadRequestException(
        `Invalid section name: ${sectionName}. Valid sections are: ${this.SECTION_NAMES.join(', ')}`,
      );
    }

    // Check template exists and user owns it
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, sections: true, is_public: true },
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

    // Apply auto-fixes
    const autoFixResult: AutoFixResult = this.autoFixService.autoFix(
      html,
      sectionName,
    );
    const fixedHtml = autoFixResult.html;
    const appliedFixes = autoFixResult.appliedFixes;

    this.logger.log(
      `Applied ${appliedFixes.length} auto-fixes to section "${sectionName}"`,
    );

    // Validate section
    const validationResult: ValidationResult =
      this.sectionValidationService.validateSection(sectionName, fixedHtml);

    if (!validationResult.isValid) {
      this.logger.warn(
        `Section validation failed for "${sectionName}" in template ${templateId}: ${validationResult.errors.join(', ')}`,
      );
      throw new BadRequestException({
        message: `Section validation failed for "${sectionName}"`,
        errors: validationResult.errors,
        appliedFixes,
        warnings: validationResult.warnings,
      });
    }

    // Update sections JSON
    const sections = template.sections as Record<string, string>;
    sections[sectionName] = fixedHtml;

    await this.prisma.template.update({
      where: { id: templateId },
      data: { sections },
    });

    this.logger.log(
      `Successfully set section "${sectionName}" for template: ${templateId}`,
    );

    return {
      success: true,
      errors: [],
      appliedFixes,
      warnings: validationResult.warnings || [],
    };
  }

  /**
   * Delete a section (clear its content).
   *
   * @param templateId The ID of the template
   * @param sectionName The name of the section
   * @param userId The ID of the user making the request
   * @throws NotFoundException if template doesn't exist
   * @throws ForbiddenException if user doesn't own the template
   * @throws BadRequestException if section name is invalid
   */
  async deleteSection(
    templateId: string,
    sectionName: string,
    userId: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting section "${sectionName}" for template: ${templateId}`,
    );

    // Validate section name
    if (!this.SECTION_NAMES.includes(sectionName)) {
      throw new BadRequestException(
        `Invalid section name: ${sectionName}. Valid sections are: ${this.SECTION_NAMES.join(', ')}`,
      );
    }

    // Check template exists and user owns it
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, sections: true, is_public: true },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    // Check ownership
    if (template.auth0_user_id !== userId) {
      this.logger.warn(
        `User ${userId} attempted to delete section for template ${templateId} owned by ${template.auth0_user_id}`,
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

    // Remove section from JSON
    const sections = template.sections as Record<string, string>;
    delete sections[sectionName];

    await this.prisma.template.update({
      where: { id: templateId },
      data: { sections },
    });

    this.logger.log(
      `Successfully deleted section "${sectionName}" for template: ${templateId}`,
    );
  }

  /**
   * List all sections with their status (filled/empty, has custom CSS).
   *
   * @param templateId The ID of the template
   * @returns Array of SectionStatus objects for all 10 sections
   * @throws NotFoundException if template doesn't exist
   */
  async listSections(templateId: string): Promise<SectionStatus[]> {
    this.logger.log(`Listing sections for template: ${templateId}`);

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { sections: true, section_css: true },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    const sections = template.sections as Record<string, string>;
    const sectionCss = template.section_css as Record<string, string>;

    const sectionStatuses: SectionStatus[] = this.SECTION_NAMES.map((name) => ({
      name,
      filled: !!sections[name] && sections[name].trim().length > 0,
      hasCustomCss: !!sectionCss[name] && sectionCss[name].trim().length > 0,
      type: this.SECTION_TYPES[name],
    }));

    this.logger.log(
      `Retrieved status for ${sectionStatuses.length} sections in template: ${templateId}`,
    );
    return sectionStatuses;
  }
}
