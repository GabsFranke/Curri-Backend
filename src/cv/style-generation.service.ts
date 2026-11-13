import { Injectable } from '@nestjs/common';
import { LoggerService } from '../logger/logger.service';
import * as fs from 'fs';
import * as path from 'path';
import { AVAILABLE_FONTS } from '../common/config/fonts';
import { extractPageMargins } from './style-utils';
import {
  findUnsafeStyleValues,
  hasForbiddenKeySegment,
} from './template-safety';

const hasOwn = (obj: object, key: string): boolean => Object.hasOwn(obj, key);

/** Self-hosted latin woff2 files, populated by scripts/download-fonts.ts. */
const FONT_DIR = path.join(__dirname, 'assets', 'fonts');

/** file name -> base64 payload, so a font is read from disk at most once. */
const fontDataCache = new Map<string, string | null>();

const fontFileName = (family: string, weight: string | number) =>
  `${family.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${weight}.woff2`;

function readFontBase64(file: string): string | null {
  if (fontDataCache.has(file)) return fontDataCache.get(file) ?? null;

  let encoded: string | null;
  try {
    encoded = fs.readFileSync(path.join(FONT_DIR, file)).toString('base64');
  } catch {
    encoded = null;
  }
  fontDataCache.set(file, encoded);
  return encoded;
}

/**
 * Flexible style variable section that can contain nested objects or primitive values.
 * This is the core building block for the dynamic style system.
 */
export interface StyleVariableSection {
  [key: string]: string | number | boolean | StyleVariableSection;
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

/** A page setting stored as a boolean or as the text 'true' or 'false' (Boolean('false') is true). */
function pageFlag(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  return typeof value === 'string'
    ? value.trim().toLowerCase() === 'true'
    : Boolean(value);
}

@Injectable()
export class StyleGenerationService {
  // Not injected: many callers build the service with `new`
  private readonly logger = new LoggerService(StyleGenerationService.name);

  /**
   * Converts a dynamic JSON object into a CSS string with custom properties.
   * Uses kebab-case naming convention for CSS variable names.
   *
   * @param styleVariables The style variables as a StyleVariables object.
   * @returns A string containing the generated CSS.
   */
  generateCssFromVariables(styleVariables: StyleVariables): string {
    if (!styleVariables || typeof styleVariables !== 'object') {
      this.logger.warn(
        'Style variables are not a valid object. Returning empty CSS.',
      );
      return '';
    }

    let css = ':root {\n';
    const variables = this.flattenStyleVariables(styleVariables);

    for (const [key, value] of Object.entries(variables)) {
      // Bad values may already be stored, so skip them instead of emitting them
      const unsafe = findUnsafeStyleValues({ [key]: value });
      if (unsafe.length > 0) {
        this.logger.warn(`Skipping unsafe style variable: ${unsafe[0]}`);
        continue;
      }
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
      // Stored data may hold keys that were never allowed, so they are skipped here too
      if (hasForbiddenKeySegment(key)) {
        this.logger.warn(
          `Skipping style variable with a forbidden key: ${key}`,
        );
        continue;
      }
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
   * Converts a string to kebab-case, handling camelCase, snake_case, and dot notation.
   */
  private toKebabCase(str: string): string {
    return str
      .replace(/\./g, '-') // Convert dots to hyphens (for compatibility)
      .replace(/_/g, '-') // Convert underscores to hyphens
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
      if (!hasOwn(variablesObj, key)) {
        return false;
      }
      if (typeof variablesObj[key] !== 'object' || variablesObj[key] === null) {
        return false;
      }
    }

    // Everything else is flexible, as long as no value can leave its declaration
    return findUnsafeStyleValues(variablesObj).length === 0;
  }

  /**
   * Normalize style variables by converting dot-notation keys to proper nested objects.
   * e.g., {"font_size.body": "16px"} becomes {"font_size": {"body": "16px"}}
   * This ensures consistent data structure for the frontend.
   */
  public normalizeStyleVariables(variables: StyleVariables): StyleVariables {
    // A template can keep more groups, such as the `scene` settings of a 3D
    // template; they are unflattened the same way and nothing else is dropped
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(variables)) {
      if (hasForbiddenKeySegment(key)) {
        this.logger.warn(
          `Skipping style variable with a forbidden key: ${key}`,
        );
        continue;
      }
      result[key] =
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? this.unflattenSection(value as StyleVariableSection)
          : value;
    }
    return {
      ...result,
      typography: this.unflattenSection(variables.typography),
      colors: this.unflattenSection(variables.colors),
      layout: this.unflattenSection(variables.layout),
    };
  }

  /**
   * Unflatten a section by converting dot-notation keys to nested objects.
   */
  private unflattenSection(
    section: StyleVariableSection,
  ): StyleVariableSection {
    const result: StyleVariableSection = {};

    for (const [key, value] of Object.entries(section)) {
      // Never walk or assign through __proto__, prototype or constructor
      if (hasForbiddenKeySegment(key)) {
        this.logger.warn(
          `Skipping style variable with a forbidden key: ${key}`,
        );
        continue;
      }
      if (key.includes('.')) {
        // Split the key and create nested structure
        const parts = key.split('.');
        let current = result;
        let reachedParent = true;

        for (let i = 0; i < parts.length - 1; i++) {
          const part = parts[i];
          if (!hasOwn(current, part)) {
            current[part] = {};
          }
          // If it's already a primitive, skip (don't overwrite)
          const next = current[part];
          if (typeof next !== 'object' || next === null) {
            // This key conflicts with an existing primitive - skip the dot-notation version
            // as the nested version should take precedence
            reachedParent = false;
            break;
          }
          current = next;
        }

        // Only set if we successfully navigated to the parent
        if (reachedParent) {
          const lastPart = parts[parts.length - 1];
          // Don't overwrite if a nested version already exists
          if (!hasOwn(current, lastPart)) {
            current[lastPart] = value;
          }
        }
      } else if (typeof value === 'object' && value !== null) {
        // Recursively unflatten nested objects
        result[key] = this.unflattenSection(value);
      } else {
        // Keep primitive values as-is (these take precedence over dot-notation)
        result[key] = value;
      }
    }

    return result;
  }

  /**
   * Generates Google Fonts @import URL based on the fonts used in style variables.
   */
  generateFontImports(styleVars: StyleVariables): string {
    if (!styleVars || typeof styleVars !== 'object') {
      return '';
    }

    const flattenedStyles = this.flattenStyleVariables(styleVars);

    const usedFontValues = new Set<string>();

    // Find all font-family values in the styles
    // The flattened keys use kebab-case format like "typography-font-family-body"
    for (const [key, value] of Object.entries(flattenedStyles)) {
      if (key.includes('font-family') && typeof value === 'string') {
        usedFontValues.add(value);
      }
    }

    if (usedFontValues.size === 0) {
      return '';
    }

    const fontsToImport: { family: string; weights: Set<string | number> }[] =
      [];

    // Match used fonts with the available Google Fonts
    for (const fontValue of usedFontValues) {
      const matchingFont = AVAILABLE_FONTS.find(
        (font) => font.value === fontValue && font.provider === 'google',
      );

      if (matchingFont) {
        const family = matchingFont.label.replace(/\s/g, '+');
        let existingEntry = fontsToImport.find((f) => f.family === family);

        if (!existingEntry) {
          existingEntry = { family, weights: new Set() };
          fontsToImport.push(existingEntry);
        }

        // For simplicity, we'll import all available weights for the selected font.
        // A more advanced implementation could scan for `font-weight` variables.
        matchingFont.weights.forEach((weight) =>
          existingEntry.weights.add(weight),
        );
      }
    }

    if (fontsToImport.length === 0) {
      return '';
    }

    // Embed the fonts rather than linking them. Rendering waits for the
    // network to go idle, so a remote @import makes PDF export depend on
    // reaching Google at render time: slow fetches push export past its
    // timeout, and offline it silently falls back to default faces. Inlining
    // the self-hosted woff2 removes the dependency entirely and makes the
    // preview and the export use byte-identical fonts.
    const faces: string[] = [];

    for (const font of fontsToImport) {
      // '+' is how the family was encoded for the URL form; the CSS
      // font-family name uses spaces.
      const family = font.family.replace(/\+/g, ' ');

      const weights = Array.from(font.weights)
        .map(Number)
        .filter((weight) => Number.isFinite(weight))
        .sort((a, b) => a - b);

      for (const weight of weights) {
        const encoded = readFontBase64(fontFileName(family, weight));
        // A missing file means this weight was never downloaded. Skip it so
        // the family falls back through its own CSS stack, rather than
        // reaching for the network.
        if (!encoded) continue;

        faces.push(
          `@font-face{font-family:'${family}';font-style:normal;` +
            `font-weight:${weight};font-display:swap;` +
            `src:url(data:font/woff2;base64,${encoded}) format('woff2');}`,
        );
      }
    }

    return faces.join('\n');
  }

  /**
   * Generate A4 page constraint CSS to match PDF output exactly
   * A4 dimensions: 210mm x 297mm (8.27" x 11.69")
   * Page margins are extracted from styleVariables.layout.page with sensible defaults
   *
   * @param styleVariables Style variables containing page margin configuration
   */
  generateA4ConstraintCSS(styleVariables: StyleVariables): string {
    // Extract page margins from style variables with defaults
    const pageMargins = extractPageMargins(styleVariables);

    // Calculate content area height based on page margins
    const a4Height = '297mm';

    return `
      /* A4 Constraint CSS */
      /* The paper: white on the canvas, as in the PDF, so a template that paints
         no page background is not transparent, and one that paints a column on
         the canvas (its CSS comes after this) is not covered by an opaque body. */
      html {
        background: #ffffff;
      }
      body {
        margin: 0;
        padding: 0;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        /* Ensure consistent font rendering */
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        text-rendering: optimizeLegibility;
      }
      
      /* A4 page container */
      .a4-page {
        width: 210mm;
        min-height: ${a4Height};
        margin: 20px auto;
        background: white;
        box-shadow: 0 4px 8px rgba(0,0,0,0.1);
        position: relative;
        overflow: hidden;
      }
      
      /* Content area - no padding here, margins applied to .cv-container instead */
      .a4-content {
        width: 100%;
        min-height: ${a4Height};
        box-sizing: border-box;
        overflow-wrap: break-word;
        word-wrap: break-word;
      }
      
      /* Apply page margins to the actual CV container */
      /* This is the single source of truth for page margins */
      .cv-container {
        padding: var(--layout-page-margin-top, ${pageMargins.top}) var(--layout-page-margin-right, ${pageMargins.right}) var(--layout-page-margin-bottom, ${pageMargins.bottom}) var(--layout-page-margin-left, ${pageMargins.left}) !important;
        box-sizing: border-box;
      }
      
      ${this.generatePageBreakCSS(styleVariables)}
    `;
  }

  /**
   * Generate complete CSS including variables, fonts, and A4 constraints.
   * Used for preview rendering.
   */
  generateCompleteCSS(styleVariables: StyleVariables, baseCss: string): string {
    const fontImports = this.generateFontImports(styleVariables);
    const variablesCss = this.generateCssFromVariables(styleVariables);
    const a4Constraints = this.generateA4ConstraintCSS(styleVariables);

    return this.neutraliseStyleClose(
      `${fontImports}\n${variablesCss}\n${a4Constraints}\n${baseCss}`,
    );
  }

  /**
   * Generate CSS for PDF generation (without A4 constraints).
   * PDF margins are handled by Puppeteer, not CSS.
   * Includes page break rules based on user settings.
   */
  generatePdfCSS(styleVariables: StyleVariables, baseCss: string): string {
    const fontImports = this.generateFontImports(styleVariables);
    const variablesCss = this.generateCssFromVariables(styleVariables);
    const pageBreakCss = this.generatePageBreakCSS(styleVariables);

    return this.neutraliseStyleClose(
      `${fontImports}\n${variablesCss}\n${pageBreakCss}\n${baseCss}`,
    );
  }

  /**
   * Stored CSS ends up inside a <style> tag, so a literal "</style" would end
   * the tag. The escaped form is the same text in CSS but is not a tag to the browser.
   */
  private neutraliseStyleClose(css: string): string {
    return css.replace(/<\/style/gi, '<\\/style');
  }

  /**
   * Generate page break CSS rules based on user settings.
   * Used in both preview and PDF generation.
   */
  private generatePageBreakCSS(styleVariables: StyleVariables): string {
    const layout = styleVariables.layout;
    const page = (layout?.page as StyleVariableSection) || {};

    // Extract page break behavior settings
    const allowSectionBreaks = pageFlag(
      page.allow_section_breaks ?? page.allowSectionBreaks,
      true,
    );
    const allowItemBreaks = pageFlag(
      page.allow_item_breaks ?? page.allowItemBreaks,
      false,
    );

    // Build page break rules based on settings
    const sectionBreakRule = allowSectionBreaks ? 'auto' : 'avoid';
    const itemBreakRule = allowItemBreaks ? 'auto' : 'avoid';

    return `
      /* Page break handling for sections - user configurable */
      .cv-section, section {
        page-break-inside: ${sectionBreakRule};
        break-inside: ${sectionBreakRule};
      }
      
      /* Page break handling for individual items - user configurable */
      .experience-item, .education-item, .project-item,
      .certification-item, .award-item, .publication-item,
      .volunteer-item, .skill-category, .language-item {
        page-break-inside: ${itemBreakRule};
        break-inside: ${itemBreakRule};
      }
      
      /* Prevent headings from being orphaned at bottom of page */
      h1, h2, h3, h4, h5, h6 {
        page-break-after: avoid;
        break-after: avoid;
      }
    `;
  }
}
