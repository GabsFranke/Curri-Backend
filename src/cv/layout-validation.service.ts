import { Injectable } from '@nestjs/common';
import { Parser } from 'htmlparser2';

/**
 * Validation result interface
 */
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings?: string[];
}

/**
 * Service for validating layout HTML in the new template architecture.
 * Layouts are structural containers with section placeholders.
 * They should NOT contain user data or render_section blocks.
 */
@Injectable()
export class LayoutValidationService {
  /**
   * All 11 required sections that must have placeholders in the layout
   */
  private readonly REQUIRED_SECTIONS = [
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
   * Validates a layout HTML string.
   * Checks for:
   * 1. All 10 required section placeholders
   * 2. Valid HTML structure (balanced tags, proper nesting)
   * 3. No user data expressions (data-path attributes)
   * 4. No render_section blocks (should use partials instead)
   *
   * @param html The layout HTML to validate
   * @returns ValidationResult with isValid flag and any errors
   */
  public validateLayout(html: string): ValidationResult {
    const errors: string[] = [];

    // 1. Check for all required section placeholders
    this.validateSectionPlaceholders(html, errors);

    // 2. Validate HTML structure
    this.validateHtmlStructure(html, errors);

    // 3. Check for user data expressions (should not exist in layout)
    this.validateNoUserData(html, errors);

    // 4. Check for render_section blocks (should use partials instead)
    this.validateNoRenderSectionBlocks(html, errors);

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Validates that all 10 required section placeholders are present.
   * Uses the pattern: {{#> section "name"}}{{/section}}
   *
   * @param html The layout HTML to validate
   * @param errors Array to push validation errors to
   */
  private validateSectionPlaceholders(html: string, errors: string[]): void {
    for (const section of this.REQUIRED_SECTIONS) {
      // Pattern: {{#> section "name"}}{{/section}}
      // Allow for whitespace variations
      const pattern = new RegExp(
        `{{\\s*#>\\s*section\\s+"${section}"\\s*}}[\\s\\S]*?{{\\s*/section\\s*}}`,
        'g',
      );

      if (!pattern.test(html)) {
        errors.push(
          `Missing placeholder for section: ${section}. ` +
            `Expected pattern: {{#> section "${section}"}}{{/section}}`,
        );
      }
    }
  }

  /**
   * Validates basic HTML structure using htmlparser2.
   * Checks for balanced tags and proper nesting.
   *
   * @param html The HTML string to validate
   * @param errors Array to push validation errors to
   */
  private validateHtmlStructure(html: string, errors: string[]): void {
    const parser = new Parser(
      {
        onerror(error: Error) {
          errors.push(`HTML parsing error: ${error.message}`);
        },
      },
      { decodeEntities: true, xmlMode: false },
    );
    parser.write(html);
    parser.end();
  }

  /**
   * Validates that the layout does not contain data-path attributes.
   * Layouts should only define structure, not render user data.
   *
   * @param html The layout HTML to validate
   * @param errors Array to push validation errors to
   */
  private validateNoUserData(html: string, errors: string[]): void {
    if (/data-path\s*=/.test(html)) {
      errors.push(
        'Layout should not contain data-path attributes. ' +
          'User data should be rendered in sections, not in the layout.',
      );
    }
  }

  /**
   * Validates that the layout does not contain render_section blocks.
   * The agent should use {{#> section}} partials, and the system
   * will wrap them in render_section blocks during composition.
   *
   * @param html The layout HTML to validate
   * @param errors Array to push validation errors to
   */
  private validateNoRenderSectionBlocks(html: string, errors: string[]): void {
    if (/{{\s*#render_section/.test(html)) {
      errors.push(
        'Layout should use {{#> section "name"}}{{/section}} partials.',
      );
    }
  }
}
