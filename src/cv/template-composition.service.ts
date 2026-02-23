import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { HandlebarsService } from './handlebars.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService,  } from './style-generation.service';
import { LoggerService } from '../logger/logger.service';

export interface ComposedTemplate {
  html: string;
  css: string;
  variables: StyleVariables;
  metadata: {
    emptySections: string[];
    undefinedVariables: string[];
  };
}

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

@Injectable()
export class TemplateCompositionService {
  private readonly logger = new LoggerService();

  constructor(
    private readonly prisma: PrismaService,
    private readonly handlebarsService: HandlebarsService,
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  /**
   * Compose a template by combining layout, sections, and CSS layers
   * @param templateId The template ID to compose
   * @returns The composed template with HTML, CSS, variables, and metadata
   */
  async composeTemplate(templateId: string): Promise<ComposedTemplate> {
    this.logger.log(`Composing template: ${templateId}`);

    // 1. Load template with all components
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    // 2. Replace section placeholders with wrapped content
    let html = template.layout_html || '';
    const sections = (template.sections as Record<string, string>) || {};
    const emptySections: string[] = [];

    // List of all required sections
    const REQUIRED_SECTIONS = [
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

    for (const sectionName of REQUIRED_SECTIONS) {
      // Use regex to handle whitespace variations in placeholders
      const placeholderRegex = new RegExp(
        `\\{\\{#>\\s*section\\s+"${sectionName}"\\s*\\}\\}\\{\\{\\/section\\}\\}`,
        'g',
      );
      const sectionContent = sections[sectionName] || '';

      if (!sectionContent || sectionContent.trim() === '') {
        emptySections.push(sectionName);
        // Replace with empty wrapped section
        const wrapped = `{{#render_section "${sectionName}"}}{{/render_section}}`;
        html = html.replace(placeholderRegex, wrapped);
      } else {
        // Replace with wrapped section content
        // Escape $ characters in section content to prevent String.replace() interpretation
        const escapedContent = sectionContent.replace(/\$/g, '$$$$');
        const wrapped = `{{#render_section "${sectionName}"}}${escapedContent}{{/render_section}}`;
        html = html.replace(placeholderRegex, wrapped);
      }
    }

    // 3. Combine CSS layers
    const styleVariables =
      template.style_variables as unknown as StyleVariables;
    const globalCss = template.global_css || '';
    const sectionCss =
      (template.section_css as unknown as Record<string, string>) || {};

    const fontImports =
      this.styleGenerationService.generateFontImports(styleVariables);
    const cssVariables =
      this.styleGenerationService.generateCssFromVariables(styleVariables);

    // NOTE: A4 constraints are NOT included in composed CSS
    // They are preview-specific and should be added by the frontend at render time
    // This allows for dynamic page margin adjustments without re-composing the template

    // Combine all CSS layers in order (without A4 constraints)
    const cssLayers = [
      fontImports,
      cssVariables,
      globalCss,
      ...Object.values(sectionCss),
    ];

    const css = cssLayers.filter((layer) => layer.trim() !== '').join('\n\n');

    // 4. Validate composition
    const validation = this.validateComposition(html, css, styleVariables);

    // 5. Return composed template
    return {
      html,
      css,
      variables: styleVariables,
      metadata: {
        emptySections,
        undefinedVariables: validation.errors
          .filter((err) => err.includes('undefined variable'))
          .map((err) => {
            // Extract variable name from error message
            const match = err.match(/variable ['"]([^'"]+)['"]/);
            return match ? match[1] : '';
          })
          .filter((v) => v !== ''),
      },
    };
  }

  /**
   * Validate a composed template
   * @param html The composed HTML
   * @param css The composed CSS
   * @param variables The style variables
   * @returns Validation result with errors and warnings
   */
  validateComposition(
    html: string,
    css: string,
    variables: StyleVariables,
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // 1. Check for empty sections (warn if any)
    const emptySectionMatches = html.match(
      /{{#render_section "([^"]+)"}}{{\/render_section}}/g,
    );
    if (emptySectionMatches) {
      emptySectionMatches.forEach((match) => {
        const sectionName = match.match(/"([^"]+)"/)?.[1];
        if (sectionName) {
          warnings.push(`Section "${sectionName}" is empty`);
        }
      });
    }

    // 2. Validate CSS variables are defined
    const flattenedVariables =
      this.styleGenerationService['flattenStyleVariables'](variables);
    const definedVariables = new Set(Object.keys(flattenedVariables));

    // Extract all var(--name) references from CSS
    const varRegex = /var\(--([a-zA-Z0-9-_]+)\)/g;
    let match;
    const usedVariables = new Set<string>();

    while ((match = varRegex.exec(css)) !== null) {
      usedVariables.add(match[1]);
    }

    // Check for undefined variables
    for (const varName of usedVariables) {
      if (!definedVariables.has(varName)) {
        errors.push(
          `CSS uses undefined variable '--${varName}'. Define it in style_variables.`,
        );
      }
    }

    // 3. Validate final Handlebars compiles
    try {
      // Try to compile the template (without data, just syntax check)
      this.handlebarsService.compile(html, {});
    } catch (error) {
      errors.push(
        `Handlebars compilation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Get base CSS for a template (without CSS variables or A4 constraints).
   * Used for PDF generation where variables are generated fresh from CV customizations.
   * @param templateId The template ID
   * @returns Base CSS (global + section CSS only)
   */
  async getBaseCss(templateId: string): Promise<string> {
    this.logger.log(`Getting base CSS for template: ${templateId}`);

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    const globalCss = template.global_css || '';
    const sectionCss =
      (template.section_css as unknown as Record<string, string>) || {};

    // Only include global CSS and section CSS
    // NO font imports, NO CSS variables, NO A4 constraints
    const cssLayers = [globalCss, ...Object.values(sectionCss)];

    return cssLayers.filter((layer) => layer.trim() !== '').join('\n\n');
  }
}
