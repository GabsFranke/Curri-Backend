import { Injectable } from '@nestjs/common';
import * as cheerio from 'cheerio';
import postcss from 'postcss';
import { Parser } from 'htmlparser2';
import {
  StyleGenerationService,
  StyleVariableSection,
  StyleVariables,
} from './style-generation.service';
import { HandlebarsService } from './handlebars.service';
import { zodSchemaToPaths } from '../agent/utils/zod-schema-to-paths';
import { CvPreviewContentSchema } from '../agent/schemas/cv-preview-content.schema';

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
  private readonly EDITABLE_PATHS: string[];

  constructor(
    private readonly styleGenerationService: StyleGenerationService,
    private readonly handlebarsService: HandlebarsService,
  ) {
    this.EDITABLE_PATHS = zodSchemaToPaths(CvPreviewContentSchema);
  }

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

    // 1. Validate Handlebars syntax
    this.validateHandlebarsSyntax(html, errors);

    // 2. Validate Handlebars #render_section helpers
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
      const path = element.attr('data-path');

      if (!path) {
        errors.push(
          `Element ${i + 1} with [data-editable] is missing a 'data-path' attribute.`,
        );
        return; // Skip further validation for this element
      }

      // 2.1: Validate Rule of One - Check only the text content, ignoring attributes.
      const elementText = element.text();
      const handlebarsExpressions = elementText.match(/\{\{[^}]*\}\}/g) || [];
      if (handlebarsExpressions.length > 1) {
        errors.push(
          `Element with 'data-path="${path}"' violates the Rule of One. It contains ${handlebarsExpressions.length} Handlebars expressions in its text content, but only one is allowed. Composite fields are forbidden.`,
        );
      }
    });

    // 2.2: Validate that all data-path attributes correspond to valid schema paths
    this.validateDataPaths(html, errors);

    // 3. Validate Array Pathing - Ensure data-path inside loops includes an index
    this.validateArrayPathing(html, errors);

    // 4. Validate Mandatory Editability - Ensure all rendered data is editable
    this.validateMandatoryEditability(html, errors);

    // 5. Validate Deletable Items
    this.validateDeletableItems(html, errors);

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
    const parser = new Parser(
      {
        onerror(error: Error) {
          errors.push(`HTML parsing error: ${error.message}`);
        },
      },
      { decodeEntities: true, xmlMode: false }, // xmlMode: false allows for HTML's lenient parsing
    );
    parser.write(html);
    parser.end();
  }

  /**
   * Validates Handlebars syntax by attempting to compile the template.
   *
   * @param html The HTML string with Handlebars expressions
   * @param errors Array to push validation errors to
   */
  private validateHandlebarsSyntax(html: string, errors: string[]): void {
    try {
      // We don't need the output, just the act of compiling to catch errors.
      this.handlebarsService.compile(html, {});
    } catch (e) {
      if (e instanceof Error) {
        errors.push(`Handlebars syntax error: ${e.message}`);
      } else {
        errors.push('An unknown Handlebars syntax error occurred.');
      }
    }
  }

  /**
   * Validates that editable elements inside `#each` loops have unambiguous paths.
   * This enforces "Contract 3: Array Pathing".
   *
   * @param html The HTML string to validate
   * @param errors Array to push validation errors to
   */
  private validateArrayPathing(html: string, errors: string[]): void {
    // This regex finds all #each loops and captures the inner content.
    // It handles both simple aliases like `{{#each items}}` and parameterized ones like `{{#each items as |item index|}}`.
    const eachLoopRegex = /{{#each\s+[^}]+}}([\s\S]*?){{\/each}}/g;
    let match;

    while ((match = eachLoopRegex.exec(html)) !== null) {
      const loopContent = match[1];
      const editableElementInLoopRegex =
        /<[^>]*data-editable[^>]*data-path="([^"]+)"[^>]*>/g;
      let editableMatch;

      while (
        (editableMatch = editableElementInLoopRegex.exec(loopContent)) !== null
      ) {
        const path = editableMatch[1];
        // A valid path inside a loop must contain an index variable.
        // This regex checks for `.[index]` or `.{{...}}` patterns.
        const hasIndex = /\.{{[^}]+}}\.|\.\d+\./.test(path);
        if (!hasIndex) {
          errors.push(
            `Ambiguous data-path "${path}" found inside a {{#each}} loop. Elements inside loops must include an index variable in their data-path (e.g., "experience.{{@index}}.job_title"). This is required to make each element uniquely addressable for editing.`,
          );
        }
      }
    }
  }

  /**
   * Validates that all rendered user data is wrapped in an editable element.
   * This enforces "Contract 4: Mandatory Editability".
   *
   * @param html The HTML string to validate
   * @param errors Array to push validation errors to
   */
  private validateMandatoryEditability(html: string, errors: string[]): void {
    const $ = cheerio.load(html);
    const handlebarsDataRegex = /{{{?\s*([a-zA-Z0-9_.[\]]+)\s*}?}}/g;

    $('body *').each((i, el) => {
      const element = $(el);

      // We only care about elements that do NOT have the data-editable attribute.
      if (element.is('[data-editable]')) {
        return;
      }

      // Check the direct text content of the element for Handlebars expressions.
      const childNodes = element.contents();
      childNodes.each((j, node) => {
        if (node.type === 'text') {
          const text = $(node).text();
          let match;
          while ((match = handlebarsDataRegex.exec(text)) !== null) {
            const path = match[1];
            // Normalize path by removing array accessors for lookup
            const basePath = path.split('.')[0];
            if (
              this.EDITABLE_PATHS.some((p) => p.startsWith(basePath)) &&
              !path.startsWith('section_metadata') // section_metadata is a special case
            ) {
              const tagName = (el as cheerio.TagElement).tagName;
              const errorMsg = `Data field "${path}" is rendered but its parent element <${tagName}> is not marked as [data-editable].`;
              if (!errors.includes(errorMsg)) {
                errors.push(errorMsg);
              }
            }
          }
        }
      });
    });
  }

  /**
   * Validates that items inside `#each` loops are correctly marked as deletable.
   * This enforces "Contract 5: Deletable Items".
   *
   * @param html The HTML string to validate
   * @param errors Array to push validation errors to
   */
  private validateDeletableItems(html: string, errors: string[]): void {
    const stack: { variable: string; startIndex: number }[] = [];
    const openRegex = /{{#each\s+([a-zA-Z0-9_.]+)}}/g;
    const closeRegex = /{{\/each}}/g;

    let match;
    const events = [];

    while ((match = openRegex.exec(html)) !== null) {
      events.push({ type: 'open', index: match.index, variable: match[1] });
    }
    while ((match = closeRegex.exec(html)) !== null) {
      events.push({ type: 'close', index: match.index });
    }

    events.sort((a, b) => a.index - b.index);

    for (const event of events) {
      if (event.type === 'open') {
        stack.push({ variable: event.variable!, startIndex: event.index });
      } else if (event.type === 'close' && stack.length > 0) {
        const lastOpen = stack.pop()!;
        const openTagMatch = html
          .substring(lastOpen.startIndex)
          .match(/{{#each\s+([a-zA-Z0-9_.]+)}}/);
        const openTagLength = openTagMatch ? openTagMatch[0].length : 0;
        const body = html.substring(
          lastOpen.startIndex + openTagLength,
          event.index,
        );

        const $ = cheerio.load(body.trim(), { xmlMode: false });
        const rootElements = $('body').children();

        if (rootElements.length === 0) continue;

        if (rootElements.length > 1) {
          errors.push(
            `Content inside {{#each ${lastOpen.variable}}} must be wrapped in a single container.`,
          );
          continue;
        }

        const container = rootElements.first();
        if (!container.is('[data-deletable-item]')) {
          errors.push(
            `Container in {{#each ${lastOpen.variable}}} is missing 'data-deletable-item'.`,
          );
        }
      }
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

  /**
   * Validates that all data-path attributes correspond to valid schema paths.
   *
   * @param html The HTML string to validate
   * @param errors Array to push validation errors to
   */
  private validateDataPaths(html: string, errors: string[]): void {
    const $ = cheerio.load(html);
    const elementsWithDataPath = $('[data-path]');
    const validPathsSet = new Set(this.EDITABLE_PATHS);

    elementsWithDataPath.each((i, el) => {
      const element = $(el);
      const pathAttr = element.attr('data-path');

      if (pathAttr) {
        // Normalize the path by removing Handlebars expressions and numeric indices for validation.
        // e.g., "experience.{{@index}}.job_title" becomes "experience.0.job_title"
        // e.g., "experience.{{@index}}.highlights.{{@index}}" becomes "experience.0.highlights.0"
        let normalizedPath = pathAttr.replace(/{{\s*@index\s*}}/g, '0');
        
        // Also handle any numeric indices that might already be in the path
        normalizedPath = normalizedPath.replace(/\.\d+/g, '.0');

        // Check if the normalized path exists in the valid paths
        const isValid = validPathsSet.has(normalizedPath) || 
                       // Also check if it's a valid array item path pattern
                       Array.from(validPathsSet).some(validPath => {
                         // Convert both paths to wildcard patterns for comparison
                         // "experience.0.highlights.0" -> "experience.*.highlights.*"
                         const pattern = validPath.replace(/\.\d+/g, '.*'); 
                         const normalizedPattern = normalizedPath.replace(/\.\d+/g, '.*');
                         return pattern === normalizedPattern;
                       });

        if (!isValid) {
          // Find similar paths to suggest
          const pathParts = normalizedPath.split('.');
          const basePath = pathParts[0];
          const suggestedPaths = Array.from(validPathsSet)
            .filter(p => p.startsWith(basePath))
            .slice(0, 8); // Show up to 8 suggestions
          
          let errorMsg = `Invalid data-path: "${pathAttr}"`;
          if (suggestedPaths.length > 0) {
            errorMsg += `\n  → Valid paths for "${basePath}": ${suggestedPaths.join(', ')}`;
          } else {
            // Show all top-level sections if base path is wrong
            const topLevelPaths = Array.from(new Set(
              Array.from(validPathsSet).map(p => p.split('.')[0])
            )).slice(0, 10);
            errorMsg += `\n  → "${basePath}" is not a valid section. Valid sections: ${topLevelPaths.join(', ')}`;
          }
          
          if (!errors.includes(errorMsg)) {
            errors.push(errorMsg);
          }
        }
      }
    });
  }
}
