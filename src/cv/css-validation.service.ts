import { Injectable } from '@nestjs/common';
import * as postcss from 'postcss';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { findUnsafeCss } from './template-safety';

export interface CssValidationResult {
  isValid: boolean;
  errors: CssValidationError[];
  warnings?: string[];
}

export interface CssValidationError {
  code: string;
  message: string;
  line?: number;
  context?: string;
  suggestions?: string[];
}

/**
 * Service for validating CSS against template requirements.
 * Ensures CSS uses variables instead of hardcoded values and validates variable references.
 */
@Injectable()
export class CssValidationService {
  constructor(
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  /**
   * Validates CSS against style variables.
   * Checks for:
   * - Hardcoded themeable values (colors, sizes)
   * - Undefined variable references
   * - Unused variables
   *
   * @param css The CSS string to validate
   * @param styleVariables The style variables to validate against
   * @returns Validation result with errors and warnings
   */
  validateCss(
    css: string,
    styleVariables: StyleVariables,
  ): CssValidationResult {
    const errors: CssValidationError[] = [];
    const warnings: string[] = [];

    // Unsafe CSS is refused whether or not the rest parses
    for (const message of findUnsafeCss(css)) {
      errors.push({ code: 'UNSAFE_CSS', message });
    }

    // Parse CSS
    let root: postcss.Root;
    try {
      root = postcss.parse(css);
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      const errorLine =
        error && typeof error === 'object' && 'line' in error
          ? (error as { line?: number }).line
          : undefined;
      return {
        isValid: false,
        errors: [
          ...errors,
          {
            code: 'INVALID_CSS_SYNTAX',
            message: `CSS syntax error: ${errorMessage}`,
            line: errorLine,
          },
        ],
      };
    }

    // Get flattened variables for validation
    const allowedVariables = new Set(
      Object.keys(this.flattenStyleVariables(styleVariables)),
    );
    const usedVariables = new Set<string>();

    // Check for hardcoded values and validate variable references
    root.walkDecls((decl) => {
      // Check for hardcoded themeable values
      this.checkHardcodedValues(decl, errors);

      // Extract and validate variable references
      this.validateVariableReferences(
        decl,
        allowedVariables,
        usedVariables,
        errors,
      );
    });

    // Check for unused variables
    this.checkUnusedVariables(allowedVariables, usedVariables, warnings);

    return {
      isValid: errors.length === 0,
      errors,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  /**
   * Checks for hardcoded themeable values (colors, sizes) in CSS declarations.
   * Allows hardcoded values inside var() fallbacks.
   * Note: This validation is for CSS rules, not for style variable values themselves.
   */
  private checkHardcodedValues(
    decl: postcss.Declaration,
    errors: CssValidationError[],
  ): void {
    const value = decl.value;

    // Skip if value contains var() - hardcoded values are allowed in fallbacks
    if (value.includes('var(')) {
      return;
    }

    // Check for hardcoded colors (hex, rgb, rgba, hsl, hsla)
    const colorRegex =
      /(#([0-9a-f]{3}){1,2}\b|(rgb|rgba|hsl|hsla)\s*\([^)]+\))/gi;
    const colorMatches = value.match(colorRegex);

    if (colorMatches) {
      errors.push({
        code: 'HARDCODED_COLOR',
        message: `Hardcoded color value '${colorMatches[0]}' for '${decl.prop}'. Use CSS variable instead.`,
        line: decl.source?.start?.line,
        context: `${decl.prop}: ${value}`,
        suggestions: [
          'Use var(--colors-primary) or another color variable',
          'Define a new color variable in style_variables.colors',
        ],
      });
    }

    // Check for hardcoded sizes (px, rem, em, %, vh, vw) and numeric values
    // Only flag if it's a size-related property
    const sizeProperties = [
      'width',
      'height',
      'min-width',
      'min-height',
      'max-width',
      'max-height',
      'padding',
      'padding-top',
      'padding-right',
      'padding-bottom',
      'padding-left',
      'margin',
      'margin-top',
      'margin-right',
      'margin-bottom',
      'margin-left',
      'gap',
      'row-gap',
      'column-gap',
      'font-size',
      'line-height',
      'border-width',
      'border-radius',
      'top',
      'right',
      'bottom',
      'left',
      'z-index',
      'opacity',
      'flex',
      'flex-grow',
      'flex-shrink',
      'order',
    ];

    if (sizeProperties.includes(decl.prop)) {
      // Check for sizes with units (px, rem, em, %, vh, vw)
      const sizeRegex = /\b\d+(\.\d+)?(px|rem|em|%|vh|vw)\b/gi;
      const sizeMatches = value.match(sizeRegex);

      // Check for unitless numeric values (z-index, opacity, flex, etc.)
      const numericRegex = /^\s*-?\d+(\.\d+)?\s*$/;
      const isNumericValue = numericRegex.test(value);

      if (sizeMatches) {
        errors.push({
          code: 'HARDCODED_SIZE',
          message: `Hardcoded size value '${sizeMatches[0]}' for '${decl.prop}'. Use CSS variable instead.`,
          line: decl.source?.start?.line,
          context: `${decl.prop}: ${value}`,
          suggestions: [
            'Use var(--layout-gap) or another layout variable',
            'Define a new size variable in style_variables.layout',
          ],
        });
      } else if (isNumericValue) {
        errors.push({
          code: 'HARDCODED_NUMERIC',
          message: `Hardcoded numeric value '${value}' for '${decl.prop}'. Use CSS variable instead.`,
          line: decl.source?.start?.line,
          context: `${decl.prop}: ${value}`,
          suggestions: [
            'Use var(--layout-z-index) or another appropriate variable',
            'Define a new variable in style_variables.layout',
          ],
        });
      }
    }
  }

  /**
   * Validates CSS variable references against defined style variables.
   * Tracks which variables are used.
   */
  private validateVariableReferences(
    decl: postcss.Declaration,
    allowedVariables: Set<string>,
    usedVariables: Set<string>,
    errors: CssValidationError[],
  ): void {
    const value = decl.value;

    // Extract all var() references
    const varRegex = /var\(--([a-zA-Z0-9_-]+)(?:,\s*[^)]+)?\)/g;
    let match;

    while ((match = varRegex.exec(value)) !== null) {
      const varName = match[1];

      // Check if variable is defined
      if (!allowedVariables.has(varName)) {
        errors.push({
          code: 'UNDEFINED_VARIABLE',
          message: `CSS variable '--${varName}' is not defined in style_variables`,
          line: decl.source?.start?.line,
          context: `${decl.prop}: ${value}`,
          suggestions: this.suggestSimilarVariables(varName, allowedVariables),
        });
      } else {
        usedVariables.add(varName);
      }
    }
  }

  /**
   * Checks for variables that are defined but never used in CSS.
   */
  private checkUnusedVariables(
    allowedVariables: Set<string>,
    usedVariables: Set<string>,
    warnings: string[],
  ): void {
    for (const definedVar of allowedVariables) {
      if (!usedVariables.has(definedVar)) {
        warnings.push(
          `Style variable '--${definedVar}' is defined but never used in CSS`,
        );
      }
    }
  }

  /**
   * Suggests similar variable names based on string similarity.
   */
  private suggestSimilarVariables(
    varName: string,
    allowedVariables: Set<string>,
  ): string[] {
    const suggestions: string[] = [];
    const varNameLower = varName.toLowerCase();

    // Find variables that contain similar parts
    for (const allowed of allowedVariables) {
      const allowedLower = allowed.toLowerCase();

      // Check if they share common parts
      if (
        allowedLower.includes(varNameLower) ||
        varNameLower.includes(allowedLower) ||
        this.levenshteinDistance(varNameLower, allowedLower) <= 3
      ) {
        suggestions.push(`Use var(--${allowed}) instead`);
      }
    }

    // Limit to top 3 suggestions
    return suggestions.slice(0, 3);
  }

  /**
   * Calculates Levenshtein distance between two strings.
   */
  private levenshteinDistance(str1: string, str2: string): number {
    const matrix: number[][] = [];

    for (let i = 0; i <= str2.length; i++) {
      matrix[i] = [i];
    }

    for (let j = 0; j <= str1.length; j++) {
      matrix[0][j] = j;
    }

    for (let i = 1; i <= str2.length; i++) {
      for (let j = 1; j <= str1.length; j++) {
        if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1,
            matrix[i][j - 1] + 1,
            matrix[i - 1][j] + 1,
          );
        }
      }
    }

    return matrix[str2.length][str1.length];
  }

  /**
   * Flattens style variables into a flat object with kebab-case keys.
   * This is a wrapper around StyleGenerationService's private method.
   */
  private flattenStyleVariables(
    styleVariables: StyleVariables,
  ): Record<string, string | number> {
    // Use the style generation service to flatten variables
    // We need to access the flattened format to validate variable references
    const cssString =
      this.styleGenerationService.generateCssFromVariables(styleVariables);

    // Parse the generated CSS to extract variable names
    const variables: Record<string, string | number> = {};
    const varRegex = /--([a-zA-Z0-9_-]+):\s*([^;]+);/g;
    let match;

    while ((match = varRegex.exec(cssString)) !== null) {
      variables[match[1]] = match[2].trim();
    }

    return variables;
  }
}
