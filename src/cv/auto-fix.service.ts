import { Injectable } from '@nestjs/common';
import * as cheerio from 'cheerio';
import { zodSchemaToPaths } from '../agent/utils/zod-schema-to-paths';
import { CvPreviewContentSchema } from '../agent/schemas/cv-preview-content.schema';

// Compute valid paths once at module load time to avoid performance issues
let CACHED_VALID_PATHS: string[] | null = null;

function getValidPaths(): string[] {
  if (!CACHED_VALID_PATHS) {
    try {
      CACHED_VALID_PATHS = zodSchemaToPaths(CvPreviewContentSchema);
    } catch (error) {
      console.warn(
        'Failed to generate paths from schema, using fallback:',
        error,
      );
      // Fallback to a basic set of paths if schema parsing fails
      CACHED_VALID_PATHS = [
        'name',
        'email',
        'phone',
        'location',
        'linkedin',
        'github',
        'website',
        'summary',
        'experience',
        'experience.job_title',
        'experience.company',
        'experience.location',
        'experience.start_date',
        'experience.end_date',
        'experience.description',
        'experience.highlights',
        'education',
        'education.degree',
        'education.school',
        'education.location',
        'education.start_date',
        'education.end_date',
        'education.gpa',
        'education.honors',
        'projects',
        'projects.name',
        'projects.description',
        'projects.technologies',
        'projects.link',
        'projects.highlights',
        'skills',
        'skills.category',
        'skills.items',
      ];
    }
  }
  return CACHED_VALID_PATHS;
}

/**
 * Result of an auto-fix operation
 */
export interface AutoFixResult {
  html: string;
  appliedFixes: string[];
}

/**
 * Service for automatically fixing common template errors before validation.
 * Implements auto-fix operations described in the design document.
 */
@Injectable()
export class AutoFixService {
  private get VALID_PATHS(): string[] {
    return getValidPaths();
  }

  /**
   * Apply all auto-fixes to HTML content
   *
   * @param html The HTML string to fix
   * @param sectionName The name of the section being fixed (for context)
   * @returns AutoFixResult with fixed HTML and list of applied fixes
   */
  public autoFix(html: string, sectionName: string): AutoFixResult {
    const appliedFixes: string[] = [];
    let fixedHtml = html;

    // Fix 1: Remove incorrect {{..@index}} usage
    fixedHtml = this.fixIncorrectParentIndexSyntax(fixedHtml, appliedFixes);

    // Fix 2: Add data-deletable-item to loop children
    fixedHtml = this.addDeletableItemAttribute(fixedHtml, appliedFixes);

    // Fix 3: Insert {{@index}} in data-paths inside loops
    fixedHtml = this.insertIndexPlaceholders(fixedHtml, appliedFixes);

    // Fix 4: Wrap orphan expressions in editable spans
    fixedHtml = this.wrapOrphanExpressions(
      fixedHtml,
      sectionName,
      appliedFixes,
    );

    // Fix 5: Add target="_blank" and rel to anchor tags
    fixedHtml = this.fixAnchorTags(fixedHtml, appliedFixes);

    return { html: fixedHtml, appliedFixes };
  }

  /**
   * Fix incorrect {{..@index}} or {{../@index}} syntax by replacing with {{@index}}
   * Agents often mistakenly use parent context accessor (..) with @index
   *
   * @param html The HTML string to fix
   * @param appliedFixes Array to track applied fixes
   * @returns Fixed HTML string
   */
  private fixIncorrectParentIndexSyntax(
    html: string,
    appliedFixes: string[],
  ): string {
    // Match {{..@index}}, {{.. @index}}, {{../@index}}, {{../ @index}} (with optional spaces and slashes)
    const incorrectSyntaxRegex = /{{\s*\.\.\s*\/?\s*@index\s*}}/g;

    return html.replace(incorrectSyntaxRegex, (match) => {
      appliedFixes.push(`Fixed incorrect syntax: ${match} → {{@index}}`);
      return '{{@index}}';
    });
  }

  /**
   * Add data-deletable-item attribute to direct children of {{#each}} loops
   *
   * @param html The HTML string to fix
   * @param appliedFixes Array to track applied fixes
   * @returns Fixed HTML string
   */
  private addDeletableItemAttribute(
    html: string,
    appliedFixes: string[],
  ): string {
    // Match {{#each}} loops with optional alias syntax
    const eachLoopRegex =
      /{{#each\s+([a-zA-Z0-9_.]+)(?:\s+as\s+\|[^|]+\|)?}}([\s\S]*?){{\/each}}/g;

    return html.replace(eachLoopRegex, (match, variable, content: string) => {
      try {
        const $ = cheerio.load(content.trim(), { xmlMode: false });
        const rootElements = $('body').children();

        // Only fix if there's exactly one root element
        if (rootElements.length === 1) {
          const container = rootElements.first();

          // Check if it already has the attribute
          if (!container.is('[data-deletable-item]')) {
            container.attr('data-deletable-item', '');
            appliedFixes.push(
              `Added data-deletable-item to container in {{#each ${variable}}}`,
            );
            // Return only body content to avoid wrapping in <html><head></head><body>
            const bodyContent = $('body').html() || content;
            return `{{#each ${variable}}}${bodyContent}{{/each}}`;
          }
        }
      } catch (error) {
        // If parsing fails, return original match
        console.warn(`Failed to parse loop content for ${variable}:`, error);
      }

      return match;
    });
  }

  /**
   * Insert {{@index}} placeholders in data-path attributes inside {{#each}} loops
   *
   * @param html The HTML string to fix
   * @param appliedFixes Array to track applied fixes
   * @returns Fixed HTML string
   */
  private insertIndexPlaceholders(
    html: string,
    appliedFixes: string[],
  ): string {
    // Match {{#each}} loops with optional custom index variable
    const eachLoopRegex =
      /({{#each\s+([a-zA-Z0-9_.]+)(?:\s+as\s+\|[^|]+\s+(\w+)\|)?}})([\s\S]*?){{\/each}}/g;

    return html.replace(
      eachLoopRegex,
      (
        _match,
        openTag: string,
        arrayName: string,
        indexVar: string | undefined,
        content: string,
      ) => {
        const indexPlaceholder = indexVar || '@index';
        const pathRegex = /data-path="([^"]+)"/g;

        const fixedContent = String(content).replace(
          pathRegex,
          (pathMatch: string, path: string) => {
            // Check if path starts with array name and doesn't already have an index
            if (path.startsWith(arrayName) && !path.includes('{{')) {
              // Insert index after the array name
              const fixedPath = path.replace(
                new RegExp(`^${arrayName}\\.`),
                `${arrayName}.{{${indexPlaceholder}}}.`,
              );
              appliedFixes.push(
                `Added {{${indexPlaceholder}}} to data-path: ${path} → ${fixedPath}`,
              );
              return `data-path="${fixedPath}"`;
            }
            return pathMatch;
          },
        );

        // Keep the loop's own opening tag: its block params (`as |job jobIndex|`)
        // are what the body reads, so renaming them empties every item
        return `${openTag}${fixedContent}{{/each}}`;
      },
    );
  }

  /**
   * Wrap orphan Handlebars expressions in editable spans
   *
   * @param html The HTML string to fix
   * @param _sectionName The section name for context (unused)
   * @param appliedFixes Array to track applied fixes
   * @returns Fixed HTML string
   */
  private wrapOrphanExpressions(
    html: string,
    _sectionName: string,
    appliedFixes: string[],
  ): string {
    try {
      const $ = cheerio.load(html, { xmlMode: false });

      // Traverse all elements
      $('body *').each((_i, el) => {
        const element = $(el);

        // Skip elements that already have data-editable
        if (element.is('[data-editable]')) return;

        // Check direct text content for Handlebars expressions
        const childNodes = element.contents();
        childNodes.each((_j, node) => {
          // nodeType 3 is a text node (the DOM Node.TEXT_NODE constant)
          if (node.nodeType === 3) {
            const text = $(node).text();
            const expressionRegex = /{{([a-zA-Z0-9_.[\]]+)}}/g;

            if (expressionRegex.test(text)) {
              const wrapped = text.replace(
                expressionRegex,
                (match, path: string) => {
                  appliedFixes.push(
                    `Wrapped orphan expression ${match} in editable span`,
                  );
                  return `<span data-editable data-path="${path}">${match}</span>`;
                },
              );
              $(node).replaceWith(wrapped);
            }
          }
        });
      });

      // Return only the body content to avoid wrapping in <html><head></head><body>
      return $('body').html() || html;
    } catch (error) {
      console.warn('Failed to wrap orphan expressions:', error);
      return html;
    }
  }

  /**
   * Fix anchor tags to include target="_blank" and rel="noopener noreferrer"
   * for security and proper behavior in CV templates
   *
   * @param html The HTML string to fix
   * @param appliedFixes Array to track applied fixes
   * @returns Fixed HTML string
   */
  private fixAnchorTags(html: string, appliedFixes: string[]): string {
    try {
      const $ = cheerio.load(html, { xmlMode: false });

      $('a[href]').each((_i, el) => {
        const anchor = $(el);
        const href = anchor.attr('href');

        // Skip if href is empty or just a placeholder
        if (!href || href.trim() === '' || href === '#') {
          return;
        }

        let modified = false;

        // Add target="_blank" if not present
        if (!anchor.attr('target')) {
          anchor.attr('target', '_blank');
          modified = true;
        }

        // Add rel="noopener noreferrer" if not present
        const existingRel = anchor.attr('rel');
        if (!existingRel) {
          anchor.attr('rel', 'noopener noreferrer');
          modified = true;
        } else if (
          !existingRel.includes('noopener') ||
          !existingRel.includes('noreferrer')
        ) {
          // Ensure both noopener and noreferrer are present
          const relParts = existingRel.split(/\s+/);
          if (!relParts.includes('noopener')) {
            relParts.push('noopener');
          }
          if (!relParts.includes('noreferrer')) {
            relParts.push('noreferrer');
          }
          anchor.attr('rel', relParts.join(' '));
          modified = true;
        }

        if (modified) {
          appliedFixes.push(
            `Fixed anchor tag: added target="_blank" and/or rel="noopener noreferrer" to link with href="${href}"`,
          );
        }
      });

      return $('body').html() || html;
    } catch (error) {
      console.warn('Failed to fix anchor tags:', error);
      return html;
    }
  }

  /**
   * Generate suggestions for invalid data-paths using fuzzy matching
   *
   * @param invalidPath The invalid path to find suggestions for
   * @returns Array of suggested valid paths
   */
  public suggestPaths(invalidPath: string): string[] {
    // Normalize the invalid path by removing index placeholders
    const normalizedPath = invalidPath.replace(/{{\s*@index\s*}}/g, '0');

    // Extract the base path (first segment)
    const pathParts = normalizedPath.split('.');
    const basePath = pathParts[0];

    // Find paths that start with the same base
    const matchingPaths = this.VALID_PATHS.filter((p) =>
      p.startsWith(basePath),
    ).slice(0, 8); // Limit to 8 suggestions

    if (matchingPaths.length > 0) {
      return matchingPaths;
    }

    // If no matches, suggest valid top-level sections
    const topLevelPaths = Array.from(
      new Set(this.VALID_PATHS.map((p) => p.split('.')[0])),
    ).slice(0, 10);

    return topLevelPaths;
  }

  /**
   * Calculate Levenshtein distance between two strings
   *
   * @param str1 First string
   * @param str2 Second string
   * @returns Edit distance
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
            matrix[i - 1][j - 1] + 1, // substitution
            matrix[i][j - 1] + 1, // insertion
            matrix[i - 1][j] + 1, // deletion
          );
        }
      }
    }

    return matrix[str2.length][str1.length];
  }
}
