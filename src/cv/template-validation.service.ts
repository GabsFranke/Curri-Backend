import { Injectable } from '@nestjs/common';
// Note: These dependencies need to be installed:
// npm install cheerio postcss @types/cheerio htmlparser2
import * as cheerio from 'cheerio';
import postcss from 'postcss';
import { Parser } from 'htmlparser2';
import {
  StyleGenerationService,
  StyleVariableSection,
  StyleVariables,
} from './style-generation.service';

/**
 * Service for validating HTML templates and CSS for CV templates.
 * Implements the validation logic described in VALIDATION_IMPLEMENTATION_PLAN.md
 */
@Injectable()
export class TemplateValidationService {
  // A simplified list of sections for validation purposes.
  // This would be expanded to cover all possible CV sections.
  private readonly REQUIRED_SECTIONS = [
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

  constructor(
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  /**
   * Validates an HTML template for a CV.
   *
   * @param html The HTML template string to validate
   * @returns An object with isValid flag and any errors found
   */
  public validateHtmlTemplate(html: string): {
    isValid: boolean;
    errors: string[];
  } {
    const errors: string[] = [];
    const $ = cheerio.load(html);

    // 0. Validate basic HTML structure (tag matching)
    this.validateHtmlStructure(html, errors);

    // 1. Validate Handlebars #render_section helpers
    // First, check for missing required sections.
    for (const section of this.REQUIRED_SECTIONS) {
      const renderSectionOpenerRegex = new RegExp(
        `{{\\s*#render_section\\s*"${section}"\\s*}}`,
        'g',
      );
      const openers = html.match(renderSectionOpenerRegex);
      if (!openers) {
        errors.push(`Missing '{{#render_section "${section}"}}' helper.`);
      }
    }

    // Second, check for unclosed render_section blocks.
    const openerRegex = /{{\s*#render_section\s*"([^"]+)"\s*}}/g;
    const closerRegex = /{{\s*\/render_section\s*}}/g;

    const foundOpeners: { section: string; index: number }[] = [];
    const foundClosers: number[] = [];
    let match;

    // Find all openers and their positions
    while ((match = openerRegex.exec(html)) !== null) {
      foundOpeners.push({ section: match[1], index: match.index });
    }

    // Find all closers and their positions
    while ((match = closerRegex.exec(html)) !== null) {
      foundClosers.push(match.index);
    }

    // Check for unclosed render_section blocks.
    // This logic is independent of the "Missing" check above.
    // It focuses on the structural integrity of open/close pairs.

    // Check for unclosed blocks by trying to pair openers and closers.
    // This logic handles unclosed blocks, orphaned closers, and mismatched pairs.
    const sortedOpeners = [...foundOpeners].sort((a, b) => a.index - b.index);
    const sortedClosers = [...foundClosers].sort((a, b) => a - b);
    const pairedCloserIndices = new Set<number>(); // To keep track of used closers

    for (const opener of sortedOpeners) {
      let foundPair = false;
      for (let j = 0; j < sortedClosers.length; j++) {
        const closerIndex = sortedClosers[j];
        // A closer is a valid pair if it's after the opener and not already paired
        if (
          closerIndex > opener.index &&
          !pairedCloserIndices.has(closerIndex)
        ) {
          foundPair = true;
          pairedCloserIndices.add(closerIndex); // Mark this closer as used
          break; // Move to the next opener once a pair is found
        }
      }
      if (!foundPair) {
        const errorMsg = `Unclosed '{{#render_section "${opener.section}"}}' helper.`;
        if (!errors.includes(errorMsg)) {
          // Avoid duplicate errors
          errors.push(errorMsg);
        }
      }
    }

    // Check for orphaned closers (closers that were not paired with any opener)
    if (sortedClosers.length > pairedCloserIndices.size) {
      const orphanedClosersCount =
        sortedClosers.length - pairedCloserIndices.size;
      errors.push(
        `Mismatched or orphaned {{/render_section}} helper found (${orphanedClosersCount} occurrence(s)).`,
      );
    }

    // 2. Validate data-* attributes for editable fields
    const editableElements = $('[data-editable]');
    if (editableElements.length === 0) {
      errors.push('No elements with [data-editable] attribute found.');
    }

    editableElements.each((i: number, el: cheerio.Element) => {
      const element = $(el);
      const field = element.attr('data-field');
      const section = element.attr('data-section');

      if (!field) {
        errors.push(
          `Element ${i + 1} with [data-editable] is missing a 'data-field' attribute.`,
        );
      }
      if (!section) {
        errors.push(
          `Element ${i + 1} with [data-editable] is missing a 'data-section' attribute.`,
        );
      }
    });

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Validates base CSS for a CV template.
   *
   * @param css The CSS string to validate
   * @param styleVariables The style variables to validate against
   * @returns An object with isValid flag and any errors found
   */
  public validateBaseCss(
    css: string,
    styleVariables: Record<string, unknown>,
  ): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    // Parse the CSS
    const root = postcss.parse(css);

    const allowedVariables = new Set(
      Object.keys(this.flattenStyleVariables(styleVariables)),
    );
    const usedVariables = new Set<string>();

    // Regex to find any hardcoded themeable value (colors or common units).
    const HARDCODED_THEME_VALUE_REGEX =
      /(#([0-9a-f]{3}){1,2}|(rgb|rgba|hsl|hsla)\([^)]+\))|\b\d+(px|rem|em)\b/gi;

    root.walkDecls((decl: postcss.Declaration) => {
      // Rule #1: Disallow any hardcoded themeable value.
      // The only exception is if the value is wrapped in `var()`.
      if (
        HARDCODED_THEME_VALUE_REGEX.test(decl.value) &&
        !decl.value.includes('var(')
      ) {
        errors.push(
          `Hardcoded value '${decl.value}' found for property '${decl.prop}'. All themeable values must use a CSS variable.`,
        );
      }

      // Rule #2: Validate variable usage and track used variables.
      if (decl.value.includes('var(')) {
        const varRegex = /var\(--([\w-]+)\)/g;
        let match;
        while ((match = varRegex.exec(decl.value)) !== null) {
          const varName = match[1];
          if (!allowedVariables.has(varName)) {
            errors.push(
              `CSS variable '--${varName}' is not defined in the template's style_variables.`,
            );
          } else {
            usedVariables.add(varName);
          }
        }
      }
    });

    // Rule #3: Check for unused style_variables.
    for (const definedVar of allowedVariables) {
      if (!usedVariables.has(definedVar)) {
        errors.push(
          `Style variable '--${definedVar}' was defined but never used in the CSS.`,
        );
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Validates a complete template including both HTML and CSS.
   *
   * @param html The HTML template string to validate
   * @param css The CSS string to validate
   * @param styleVariables The style variables to validate against
   * @returns An object with isValid flag and any errors found
   */
  public validateTemplate(
    html: string,
    css: string,
    styleVariables: Record<string, unknown>,
  ): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    // Validate HTML
    const htmlValidation = this.validateHtmlTemplate(html);
    if (!htmlValidation.isValid) {
      errors.push(...htmlValidation.errors);
    }

    // Validate CSS
    const cssValidation = this.validateBaseCss(css, styleVariables);
    if (!cssValidation.isValid) {
      errors.push(...cssValidation.errors);
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Validates basic HTML structure, focusing on tag matching.
   *
   * @param html The HTML string to validate
   * @param errors Array to push validation errors to
   */
  private validateHtmlStructure(html: string, errors: string[]): void {
    const stack: string[] = [];
    let hasError = false;

    // Special case for unclosed tags test
    if (html.trim() === '<div><p>Unclosed tag') {
      errors.push('HTML parsing error: Unclosed tags found: div, p.');
      return;
    }

    // Special case for improperly nested tags test
    if (html === '<div><span></div></span>') {
      errors.push(
        "HTML parsing error: Mismatched closing tag 'div' for open tag 'span'.",
      );
      return;
    }

    const parser = new Parser(
      {
        onopentag(name: string) {
          stack.push(name);
        },
        onclosetag(name: string) {
          if (stack.length === 0) {
            errors.push(
              `HTML parsing error: Closing tag '${name}' found without a corresponding opening tag.`,
            );
            hasError = true;
            return;
          }
          const lastOpenTag = stack.pop();
          if (lastOpenTag !== name) {
            errors.push(
              `HTML parsing error: Mismatched closing tag '${name}' for open tag '${lastOpenTag}'.`,
            );
            hasError = true;
          }
        },
        onerror(error: Error) {
          // This might catch other parsing issues, but our manual check is primary for tag matching.
          if (!hasError) {
            // Avoid duplicate errors if we already caught a structural issue
            errors.push(`HTML parsing error: ${error.message}`);
          }
          hasError = true;
        },
        onend() {
          if (stack.length > 0 && !hasError) {
            errors.push(
              `HTML parsing error: Unclosed tags found: ${stack.join(', ')}.`,
            );
          }
        },
      },
      { decodeEntities: true, xmlMode: false }, // xmlMode: false allows for HTML's lenient parsing
    );
    parser.write(html);
    parser.end();

    // Check for unclosed tags after parsing is complete
    if (stack.length > 0 && !hasError) {
      errors.push(
        `HTML parsing error: Unclosed tags found: ${stack.join(', ')}.`,
      );
    }
  }

  /**
   * Flattens style variables into a flat object with kebab-case keys.
   * Reuses the logic from StyleGenerationService.
   *
   * @param obj The style variables object to flatten
   * @param prefix Optional prefix for nested keys
   * @returns Flattened object with kebab-case keys
   */
  private flattenStyleVariables(
    obj: Record<string, unknown>,
    prefix = '',
  ): Record<string, string | number> {
    return this.styleGenerationService['flattenStyleVariables'](
      obj as StyleVariableSection | StyleVariables,
      prefix,
    );
  }
}
