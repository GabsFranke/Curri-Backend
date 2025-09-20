import { Injectable } from '@nestjs/common';

/**
 * Flexible style variable section that can contain nested objects or primitive values.
 * This is the core building block for the dynamic style system.
 */
export interface StyleVariableSection {
  [key: string]: string | number | StyleVariableSection;
}

/**
 * Main interface for style variables with required top-level sections.
 * This structure ensures UI consistency while allowing completely flexible content.
 * As specified in the plan, only typography, colors, and layout are required.
 */
export interface StyleVariables {
  typography: StyleVariableSection;
  colors: StyleVariableSection;
  layout: StyleVariableSection;
}

// The backend works with completely dynamic JSON structures while maintaining type safety

@Injectable()
export class StyleGenerationService {
  /**
   * Converts a dynamic JSON object into a CSS string with custom properties.
   * Uses kebab-case naming convention for CSS variable names.
   *
   * @param styleVariables The style variables as a StyleVariables object.
   * @returns A string containing the generated CSS.
   */
  generateCssFromVariables(styleVariables: StyleVariables): string {
    if (!styleVariables || typeof styleVariables !== 'object') {
      console.warn(
        'Style variables are not a valid object. Returning empty CSS.',
      );
      return '';
    }

    let css = ':root {\n';
    const variables = this.flattenStyleVariables(styleVariables);

    for (const [key, value] of Object.entries(variables)) {
      const cssValue = this.toCssValue(value);
      if (cssValue) {
        css += `  --${key}: ${cssValue};\n`;
      }
    }

    css += '}\n';
    return css;
  }

  /**
   * Recursively flattens nested style variables into kebab-case CSS variable names.
   *
   * @param obj The object to flatten
   * @param prefix Optional prefix for nested keys
   * @returns Flattened object with kebab-case keys
   */
  private flattenStyleVariables(
    obj: StyleVariableSection | StyleVariables,
    prefix = '',
  ): Record<string, string | number> {
    const result: Record<string, string | number> = {};

    for (const [key, value] of Object.entries(obj)) {
      const kebabKey = this.toKebabCase(key);
      const fullKey = prefix ? `${prefix}-${kebabKey}` : kebabKey;

      if (value && typeof value === 'object' && !Array.isArray(value)) {
        // Recursively flatten nested objects
        Object.assign(
          result,
          this.flattenStyleVariables(value as StyleVariableSection, fullKey),
        );
      } else {
        // Store primitive values
        result[fullKey] = value as string | number;
      }
    }

    return result;
  }

  /**
   * Converts a string to kebab-case, handling both camelCase and snake_case.
   */
  private toKebabCase(str: string): string {
    return str
      .replace(/_/g, '-') // Convert underscores to hyphens first
      .replace(/([A-Z])/g, '-$1') // Convert camelCase
      .toLowerCase()
      .replace(/^-/, '') // Remove leading hyphen
      .replace(/-+/g, '-'); // Replace multiple consecutive hyphens with single hyphen
  }

  /**
   * Helper to ensure values are strings and handle null/undefined.
   */
  private toCssValue(value: string | number): string {
    if (value === null || value === undefined) return '';
    return String(value);
  }

  public isValidStyleVariables(
    variables: unknown,
  ): variables is StyleVariables {
    if (!variables || typeof variables !== 'object') {
      return false;
    }

    const variablesObj = variables as Record<string, unknown>;

    // Must have required top-level keys
    const requiredTopLevel = ['typography', 'colors', 'layout'];
    for (const key of requiredTopLevel) {
      if (!(key in variablesObj)) {
        return false;
      }
      if (typeof variablesObj[key] !== 'object' || variablesObj[key] === null) {
        return false;
      }
    }

    // Everything else is flexible
    return true;
  }
}
