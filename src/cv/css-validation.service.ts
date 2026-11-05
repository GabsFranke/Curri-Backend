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

/** The longest variable name that gets a "did you mean" suggestion. */
const MAX_SUGGESTED_NAME = 64;

const SIZE_PROPERTIES = [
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

/** Hardcoded values found while walking the CSS, grouped for one warning each. */
interface HardcodedValues {
  colors: string[];
  sizes: string[];
  numbers: string[];
}

/** The custom properties a stylesheet defines, such as --ink in `.a { --ink: #123 }`. */
function definedProperties(css: string): string[] {
  try {
    const names: string[] = [];
    postcss.parse(css).walkDecls(/^--/, (decl) => {
      names.push(decl.prop.slice(2));
    });
    return names;
  } catch {
    return [];
  }
}

/**
 * Service for validating CSS. Syntax errors, unsafe CSS and undefined
 * var(--x) references are errors. Hardcoded colors and sizes render fine, so
 * they are warnings: the style panel just cannot control them.
 */
@Injectable()
export class CssValidationService {
  constructor(
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  /**
   * Validates CSS against style variables.
   * Errors: unsafe CSS, syntax errors, undefined variable references.
   * Warnings: hardcoded themeable values (colors, sizes), unused variables.
   * A var(--x) is defined by a style variable or by a custom property in this
   * CSS or in the template's other CSS.
   *
   * @param css The CSS string to validate
   * @param styleVariables The style variables to validate against
   * @param otherCss The template's other stylesheets, whose custom properties count as defined
   * @returns Validation result with errors and warnings
   */
  validateCss(
    css: string,
    styleVariables: StyleVariables,
    otherCss: string[] = [],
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
    const ownVariables = new Set(
      [css, ...otherCss].flatMap((sheet) => definedProperties(sheet)),
    );
    const hardcoded: HardcodedValues = { colors: [], sizes: [], numbers: [] };

    // Note hardcoded values and validate variable references
    root.walkDecls((decl) => {
      this.checkHardcodedValues(decl, hardcoded);
      this.validateVariableReferences(
        decl,
        allowedVariables,
        ownVariables,
        usedVariables,
        errors,
      );
    });

    this.warnHardcoded(hardcoded, warnings);
    this.checkUnusedVariables(allowedVariables, usedVariables, warnings);

    return {
      isValid: errors.length === 0,
      errors,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  /**
   * Notes hardcoded themeable values (colors, sizes) in a CSS declaration.
   * Hardcoded values inside var() fallbacks are fine.
   */
  private checkHardcodedValues(
    decl: postcss.Declaration,
    found: HardcodedValues,
  ): void {
    const value = decl.value;

    // Skip if value contains var() - hardcoded values are allowed in fallbacks
    if (value.includes('var(')) {
      return;
    }

    const colorRegex =
      /(#([0-9a-f]{3}){1,2}\b|(rgb|rgba|hsl|hsla)\s*\([^)]+\))/gi;
    const colorMatch = value.match(colorRegex)?.[0];
    if (colorMatch) {
      found.colors.push(`${decl.prop}: ${colorMatch}`);
    }

    if (SIZE_PROPERTIES.includes(decl.prop)) {
      const sizeMatch = value.match(/\b\d+(\.\d+)?(px|rem|em|%|vh|vw)\b/i)?.[0];
      if (sizeMatch) {
        found.sizes.push(`${decl.prop}: ${sizeMatch}`);
      } else if (/^\s*-?\d+(\.\d+)?\s*$/.test(value)) {
        found.numbers.push(`${decl.prop}: ${value.trim()}`);
      }
    }
  }

  /** One warning per kind of hardcoded value, with a few examples. */
  private warnHardcoded(found: HardcodedValues, warnings: string[]): void {
    const kinds: [string[], string][] = [
      [found.colors, 'color'],
      [found.sizes, 'size'],
      [found.numbers, 'numeric'],
    ];
    for (const [values, kind] of kinds) {
      if (values.length === 0) continue;
      const examples = [...new Set(values)].slice(0, 3).join('; ');
      warnings.push(
        `${values.length} hardcoded ${kind} value${values.length === 1 ? '' : 's'} (${examples}). They render fine, but the style panel cannot control them. Use var(--...) from style_variables to make them adjustable.`,
      );
    }
  }

  /**
   * Validates CSS variable references against defined style variables.
   * Tracks which variables are used.
   */
  private validateVariableReferences(
    decl: postcss.Declaration,
    allowedVariables: Set<string>,
    ownVariables: Set<string>,
    usedVariables: Set<string>,
    errors: CssValidationError[],
  ): void {
    const value = decl.value;

    // Extract all var() references
    const varRegex = /var\(--([a-zA-Z0-9_-]+)(?:,\s*[^)]+)?\)/g;
    let match;

    while ((match = varRegex.exec(value)) !== null) {
      const varName = match[1];

      // A style variable or a custom property the template's CSS defines
      if (ownVariables.has(varName)) {
        continue;
      }
      if (!allowedVariables.has(varName)) {
        errors.push({
          code: 'UNDEFINED_VARIABLE',
          message: `CSS variable '--${varName}' is not defined in style_variables or in the template's CSS`,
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
    // The distance table grows with both lengths, so long names get no suggestion
    if (varName.length > MAX_SUGGESTED_NAME) return suggestions;
    for (const allowed of allowedVariables) {
      if (allowed.length > MAX_SUGGESTED_NAME) continue;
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
