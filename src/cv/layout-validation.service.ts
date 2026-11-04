import { Injectable } from '@nestjs/common';
import { Parser } from 'htmlparser2';
import { findUnsafeMarkup } from './template-safety';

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
   * 1. All 11 required section placeholders
   * 2. Valid HTML structure (balanced tags, proper nesting)
   * 3. No user data expressions (data-path attributes)
   * 4. No render_section blocks (should use partials instead)
   * 5. An element with class "cv-container"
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

    // 5. Check for the cv-container element (carries page margins and breaks)
    this.validateCvContainer(html, errors);

    // 6. Scripts, event handlers, outside URLs and disallowed elements
    errors.push(...findUnsafeMarkup(html));

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Validates that all 11 required section placeholders are present.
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

  /**
   * Validates that some element has "cv-container" as a whole class token.
   * The editor applies page margins and page breaks only to that class.
   *
   * @param html The layout HTML to validate
   * @param errors Array to push validation errors to
   */
  private validateCvContainer(html: string, errors: string[]): void {
    let found = false;
    const parser = new Parser(
      {
        onopentag(_name: string, attribs: Record<string, string>) {
          if (attribs.class?.split(/\s+/).includes('cv-container')) {
            found = true;
          }
        },
      },
      { decodeEntities: true, xmlMode: false },
    );
    parser.write(html);
    parser.end();

    if (!found) {
      errors.push(
        'The layout needs one outer element with class "cv-container" ' +
          '(for example <div class="cv-container">): the editor puts the ' +
          'page margins and page breaks on it.',
      );
    }
  }
}
