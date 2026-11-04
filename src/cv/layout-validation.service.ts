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
 * Service for validating layout HTML. The layout is plain HTML: how it places
 * sections and fields is the author's choice, and the template check proves
 * that every CV field shows up.
 */
@Injectable()
export class LayoutValidationService {
  /**
   * Validates a layout HTML string.
   * Checks for:
   * 1. Valid HTML structure (balanced tags, proper nesting)
   * 2. An element with class "cv-container"
   * 3. Unsafe markup (scripts, event handlers, outside URLs)
   *
   * @param html The layout HTML to validate
   * @returns ValidationResult with isValid flag and any errors
   */
  public validateLayout(html: string): ValidationResult {
    const errors: string[] = [];

    this.validateHtmlStructure(html, errors);

    // The cv-container element carries page margins and breaks
    this.validateCvContainer(html, errors);

    // Scripts, event handlers, outside URLs and disallowed elements
    errors.push(...findUnsafeMarkup(html));

    return {
      isValid: errors.length === 0,
      errors,
    };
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
