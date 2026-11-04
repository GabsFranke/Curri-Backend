import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { CssValidationService } from './css-validation.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { findUnsafeStyleValues } from './template-safety';

export interface SetCssResult {
  success: boolean;
  errors?: string[];
  warnings?: string[];
}

/**
 * Service for managing CSS at three layers:
 * 1. Global CSS - Layout-level CSS that applies to overall template structure
 * 2. Section CSS - CSS scoped to specific sections
 * 3. Style Variables - Theme tokens (colors, fonts, spacing)
 */
@Injectable()
export class TemplateCssService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cssValidationService: CssValidationService,
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  // ==================== GLOBAL CSS METHODS ====================

  /**
   * Get global CSS for a template.
   *
   * @param templateId The template ID
   * @param userId The user ID (for authorization)
   * @returns The global CSS string
   */
  async getGlobalCss(templateId: string, userId: string): Promise<string> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { global_css: true, auth0_user_id: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to access this template',
      );
    }

    return template.global_css;
  }

  /**
   * Set global CSS for a template.
   * Validates CSS before storing.
   *
   * @param templateId The template ID
   * @param css The global CSS string
   * @param userId The user ID (for authorization)
   * @returns Validation result
   */
  async setGlobalCss(
    templateId: string,
    css: string,
    userId: string,
  ): Promise<SetCssResult> {
    // Load template with style variables for validation
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: {
        auth0_user_id: true,
        style_variables: true,
        is_public: true,
      },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    // Validate CSS
    const styleVariables =
      template.style_variables as unknown as StyleVariables;
    const validation = this.cssValidationService.validateCss(
      css,
      styleVariables,
    );

    if (!validation.isValid) {
      return {
        success: false,
        errors: validation.errors.map((e) => e.message),
        warnings: validation.warnings,
      };
    }

    // Store global CSS
    await this.prisma.template.update({
      where: { id: templateId },
      data: { global_css: css },
    });

    return {
      success: true,
      warnings: validation.warnings,
    };
  }

  /**
   * Delete global CSS (reset to empty string).
   *
   * @param templateId The template ID
   * @param userId The user ID (for authorization)
   */
  async deleteGlobalCss(templateId: string, userId: string): Promise<void> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, is_public: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    await this.prisma.template.update({
      where: { id: templateId },
      data: { global_css: '' },
    });
  }

  // ==================== SECTION CSS METHODS ====================

  /**
   * Get CSS for a specific section.
   *
   * @param templateId The template ID
   * @param sectionName The section name
   * @param userId The user ID (for authorization)
   * @returns The section CSS string (empty if not set)
   */
  async getSectionCss(
    templateId: string,
    sectionName: string,
    userId: string,
  ): Promise<string> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { section_css: true, auth0_user_id: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to access this template',
      );
    }

    const sectionCss = template.section_css as Record<string, string>;
    return sectionCss[sectionName] || '';
  }

  /**
   * Set CSS for a specific section.
   * Validates CSS before storing.
   *
   * @param templateId The template ID
   * @param sectionName The section name
   * @param css The section CSS string
   * @param userId The user ID (for authorization)
   * @returns Validation result
   */
  async setSectionCss(
    templateId: string,
    sectionName: string,
    css: string,
    userId: string,
  ): Promise<SetCssResult> {
    // Load template with style variables for validation
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: {
        auth0_user_id: true,
        style_variables: true,
        section_css: true,
        is_public: true,
      },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    // Validate CSS
    const styleVariables =
      template.style_variables as unknown as StyleVariables;
    const validation = this.cssValidationService.validateCss(
      css,
      styleVariables,
    );

    if (!validation.isValid) {
      return {
        success: false,
        errors: validation.errors.map((e) => e.message),
        warnings: validation.warnings,
      };
    }

    // Update section CSS in JSON
    const sectionCss = template.section_css as Record<string, string>;
    sectionCss[sectionName] = css;

    await this.prisma.template.update({
      where: { id: templateId },
      data: { section_css: sectionCss },
    });

    return {
      success: true,
      warnings: validation.warnings,
    };
  }

  /**
   * Delete CSS for a specific section.
   *
   * @param templateId The template ID
   * @param sectionName The section name
   * @param userId The user ID (for authorization)
   */
  async deleteSectionCss(
    templateId: string,
    sectionName: string,
    userId: string,
  ): Promise<void> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, section_css: true, is_public: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    // Remove section from section_css JSON
    const sectionCss = template.section_css as Record<string, string>;
    delete sectionCss[sectionName];

    await this.prisma.template.update({
      where: { id: templateId },
      data: { section_css: sectionCss },
    });
  }

  /**
   * List all sections that have custom CSS.
   *
   * @param templateId The template ID
   * @param userId The user ID (for authorization)
   * @returns Array of section names with custom CSS
   */
  async listSectionCss(templateId: string, userId: string): Promise<string[]> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { section_css: true, auth0_user_id: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to access this template',
      );
    }

    const sectionCss = template.section_css as Record<string, string>;
    return Object.keys(sectionCss).filter(
      (key) => sectionCss[key] && sectionCss[key].trim() !== '',
    );
  }

  // ==================== STYLE VARIABLE METHODS ====================

  /**
   * Get style variables for a template.
   *
   * @param templateId The template ID
   * @param userId The user ID (for authorization)
   * @returns The style variables object
   */
  async getStyleVariables(
    templateId: string,
    userId: string,
  ): Promise<StyleVariables> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { style_variables: true, auth0_user_id: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to access this template',
      );
    }

    return template.style_variables as unknown as StyleVariables;
  }

  /**
   * Set style variables for a template.
   * Validates structure using StyleGenerationService.
   * Normalizes dot-notation keys to proper nested objects.
   *
   * @param templateId The template ID
   * @param variables The style variables object
   * @param userId The user ID (for authorization)
   * @returns Validation result
   */
  async setStyleVariables(
    templateId: string,
    variables: StyleVariables,
    userId: string,
  ): Promise<SetCssResult> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, is_public: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (template.auth0_user_id !== userId) {
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }

    // Prevent editing public templates
    if (template.is_public) {
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    // Validate structure using StyleGenerationService
    if (!this.styleGenerationService.isValidStyleVariables(variables)) {
      // Name the unsafe values when that is the reason, else the structure
      const unsafe = findUnsafeStyleValues(variables);
      return {
        success: false,
        errors:
          unsafe.length > 0
            ? unsafe
            : [
                'Invalid style variables structure. Must have typography, colors, and layout sections.',
              ],
      };
    }

    // Normalize dot-notation keys to proper nested objects
    // This ensures consistent data structure for the frontend
    const normalizedVariables =
      this.styleGenerationService.normalizeStyleVariables(variables);

    // Store normalized style variables
    await this.prisma.template.update({
      where: { id: templateId },
      data: {
        style_variables: normalizedVariables as never,
      },
    });

    return {
      success: true,
    };
  }
}
