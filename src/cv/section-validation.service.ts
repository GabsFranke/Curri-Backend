import { Injectable } from '@nestjs/common';
import * as cheerio from 'cheerio';
import Handlebars from 'handlebars';
import { zodSchemaToPaths } from '../agent/utils/zod-schema-to-paths';
import { CvPreviewContentSchema } from '../agent/schemas/cv-preview-content.schema';
import { AutoFixService } from './auto-fix.service';
import { findUnsafeMarkup } from './template-safety';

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
        'section_metadata.about_me.title',
        'section_metadata.summary.title',
        'section_metadata.experience.title',
        'section_metadata.education.title',
        'section_metadata.projects.title',
        'section_metadata.skills.title',
        'section_metadata.certifications.title',
        'section_metadata.awards.title',
        'section_metadata.publications.title',
        'section_metadata.volunteer_experience.title',
        'section_metadata.languages.title',
        'about_me.full_name',
        'about_me.target_job_title',
        'about_me.email',
        'about_me.phone',
        'about_me.address',
        'about_me.links',
        'about_me.links.*.key',
        'about_me.links.*.value',
        'summary',
        'experience.*.job_title',
        'experience.*.company_name',
        'experience.*.location',
        'experience.*.start_date',
        'experience.*.end_date',
        'experience.*.description',
        'experience.*.highlights',
        'education.*.institution_name',
        'education.*.degree_name',
        'education.*.field_of_study',
        'education.*.start_date',
        'education.*.end_date',
        'education.*.gpa',
        'education.*.description',
        'projects.*.project_name',
        'projects.*.role',
        'projects.*.project_url',
        'projects.*.repository_url',
        'projects.*.start_date',
        'projects.*.end_date',
        'projects.*.description',
        'projects.*.technologies_used',
        'projects.*.highlights',
        'skills.summary_text',
        'skills.categorized.*.category_name',
        'skills.categorized.*.skill_list',
        'certifications.*.name',
        'certifications.*.issuing_organization',
        'certifications.*.credential_id',
        'certifications.*.credential_url',
        'certifications.*.date_obtained',
        'certifications.*.expiration_date',
        'awards.*.name',
        'awards.*.awarding_body',
        'awards.*.date_awarded',
        'awards.*.description',
        'publications.*.title',
        'publications.*.publisher_or_conference',
        'publications.*.publication_date',
        'publications.*.url',
        'publications.*.description',
        'volunteer_experience.*.organization_name',
        'volunteer_experience.*.role',
        'volunteer_experience.*.cause',
        'volunteer_experience.*.start_date',
        'volunteer_experience.*.end_date',
        'volunteer_experience.*.description',
        'volunteer_experience.*.highlights',
        'languages.*.language_name',
        'languages.*.proficiency',
      ];
    }
  }
  return CACHED_VALID_PATHS;
}

// Registered Handlebars helpers (handlebars.service.ts) that output a value
// derived from their data-path arguments
const DATA_HELPERS = [
  'formatDate',
  'toLowerCase',
  'joinArray',
  'findByProperty',
];

/**
 * Validation result for section validation
 */
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings?: string[];
}

/**
 * Service for validating section HTML content.
 * Implements section-specific validation rules based on section type (array vs singleton).
 */
@Injectable()
export class SectionValidationService {
  // Array sections require data-deletable-item and {{@index}} in paths
  private readonly ARRAY_SECTIONS = [
    'experience',
    'education',
    'projects',
    'certifications',
    'awards',
    'publications',
    'volunteer_experience',
    'languages',
  ];

  // Singleton sections don't have loops
  private readonly SINGLETON_SECTIONS = ['header', 'summary', 'skills'];

  constructor(private readonly autoFixService: AutoFixService) {}

  private get VALID_PATHS(): string[] {
    return getValidPaths();
  }

  /**
   * Validate section HTML based on section type
   *
   * @param sectionName The name of the section
   * @param html The HTML content to validate
   * @returns ValidationResult with errors and warnings
   */
  public validateSection(sectionName: string, html: string): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Determine section type
    const isArraySection = this.ARRAY_SECTIONS.includes(sectionName);
    const isSingletonSection = this.SINGLETON_SECTIONS.includes(sectionName);

    if (!isArraySection && !isSingletonSection) {
      warnings.push(
        `Unknown section type: ${sectionName}. Validation may be incomplete.`,
      );
    }

    // Type-specific validation
    if (isArraySection) {
      this.validateArraySection(html, sectionName, errors);
    } else if (isSingletonSection) {
      this.validateSingletonSection(html, sectionName, errors);
      // Validate nested arrays in singleton sections (e.g., about_me.links, skills.categorized)
      this.validateNestedArrays(html, sectionName, errors);
    }

    // Common validations for all sections
    this.validateHandlebarsSyntax(html, errors);
    this.validateEditabilityContract(html, errors);
    this.validateRuleOfOne(html, errors);
    this.validateDataPaths(html, sectionName, errors);
    this.validateNoInlineStyles(html, errors);
    errors.push(...findUnsafeMarkup(html));

    return {
      isValid: errors.length === 0,
      errors,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  /**
   * Validate array section specific rules
   * - Check for data-deletable-item on loop children
   * - Validate {{@index}} usage in data-paths
   *
   * @param html The HTML content
   * @param sectionName The section name
   * @param errors Array to collect errors
   */
  private validateArraySection(
    html: string,
    sectionName: string,
    errors: string[],
  ): void {
    // Check for {{#each}} loops
    const eachLoopRegex =
      /{{#each\s+([a-zA-Z0-9_.]+)(?:\s+as\s+\|[^|]+\s+(\w+)\|)?}}([\s\S]*?){{\/each}}/g;
    let match;
    let foundLoop = false;

    while ((match = eachLoopRegex.exec(html)) !== null) {
      foundLoop = true;
      const arrayName = match[1];
      const indexVar = match[2];
      const loopContent = match[3];

      // Check for data-deletable-item
      try {
        const $ = cheerio.load(loopContent.trim(), { xmlMode: false });
        const rootElements = $('body').children();

        if (rootElements.length === 0) {
          errors.push(`Empty content inside {{#each ${arrayName}}} loop`);
        } else if (rootElements.length > 1) {
          errors.push(
            `Content inside {{#each ${arrayName}}} must be wrapped in a single container with data-deletable-item`,
          );
        } else {
          const container = rootElements.first();
          if (!container.is('[data-deletable-item]')) {
            errors.push(
              `Container in {{#each ${arrayName}}} is missing 'data-deletable-item' attribute`,
            );
          }
        }
      } catch (error: unknown) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        errors.push(
          `Failed to parse content inside {{#each ${arrayName}}}: ${errorMessage}`,
        );
      }

      // Check for {{@index}} in data-paths
      this.validateArrayPathing(loopContent, arrayName, indexVar, errors);
    }

    // Array sections should have at least one loop
    if (!foundLoop) {
      errors.push(
        `Array section '${sectionName}' should contain at least one {{#each}} loop`,
      );
    }
  }

  /**
   * Validate that data-paths inside loops use {{@index}} or custom index variable
   *
   * @param loopContent The content inside the loop
   * @param arrayName The array being looped over
   * @param indexVar Custom index variable if specified
   * @param errors Array to collect errors
   */
  private validateArrayPathing(
    loopContent: string,
    arrayName: string,
    indexVar: string | undefined,
    errors: string[],
  ): void {
    const pathRegex = /data-path="([^"]+)"/g;
    let pathMatch;

    while ((pathMatch = pathRegex.exec(loopContent)) !== null) {
      const path = pathMatch[1];

      // Check if path references the array
      if (path.startsWith(arrayName)) {
        // Path should include index placeholder
        const indexPlaceholder = indexVar || '@index';
        const hasIndex = path.includes(`{{${indexPlaceholder}}}`);

        if (!hasIndex) {
          errors.push(
            `data-path="${path}" inside {{#each ${arrayName}}} loop is missing {{${indexPlaceholder}}} placeholder`,
          );
        }
      }
    }
  }

  /**
   * Validate singleton section specific rules
   * - Can have {{#each}} loops for nested arrays (e.g., about_me.links, skills.categorized)
   * - But should not loop over the section itself
   *
   * @param html The HTML content
   * @param sectionName The section name
   * @param errors Array to collect errors
   */
  private validateSingletonSection(
    html: string,
    sectionName: string,
    errors: string[],
  ): void {
    // Singleton sections can have nested {{#each}} loops for arrays within the section
    // (e.g., about_me.links, skills.categorized)
    // This is different from array sections where the section itself is looped over

    // Extract all {{#each}} loops with their nesting context
    const eachLoopRegex = /{{#each\s+([a-zA-Z0-9_.]+)}}([\s\S]*?){{\/each}}/g;
    const topLevelLoops: string[] = [];
    let match;

    // First pass: identify top-level loops (not nested inside other loops)
    const tempHtml = html;
    while ((match = eachLoopRegex.exec(tempHtml)) !== null) {
      const loopPath = match[1];
      const loopStart = match.index;

      // Check if this loop is inside another loop by looking backwards
      const beforeLoop = tempHtml.substring(0, loopStart);
      const openLoops = (beforeLoop.match(/{{#each/g) || []).length;
      const closeLoops = (beforeLoop.match(/{{\/each}}/g) || []).length;

      // If openLoops === closeLoops, this is a top-level loop
      if (openLoops === closeLoops) {
        topLevelLoops.push(loopPath);
      }
    }

    // Validate only top-level loops
    for (const loopPath of topLevelLoops) {
      // Check if this is a nested array (contains a dot, indicating a property)
      // Valid: about_me.links, skills.categorized
      // Invalid: experience, education (these would be top-level section loops)
      if (!loopPath.includes('.')) {
        errors.push(
          `Singleton section '${sectionName}' should not loop over top-level arrays. Found: {{#each ${loopPath}}}`,
        );
      }
    }
  }

  /**
   * Validate nested arrays within singleton sections
   * - Check for data-deletable-item on nested loop children
   * - Validate {{@index}} usage in data-paths
   *
   * @param html The HTML content
   * @param sectionName The section name
   * @param errors Array to collect errors
   */
  private validateNestedArrays(
    html: string,
    sectionName: string,
    errors: string[],
  ): void {
    // Check for {{#each}} loops over nested arrays (e.g., about_me.links, skills.categorized)
    const eachLoopRegex =
      /{{#each\s+([a-zA-Z0-9_.]+)(?:\s+as\s+\|[^|]+\s+(\w+)\|)?}}([\s\S]*?){{\/each}}/g;
    let match;

    while ((match = eachLoopRegex.exec(html)) !== null) {
      const arrayPath = match[1];
      const indexVar = match[2];
      const loopContent = match[3];

      // Only validate if this is a nested array (contains a dot)
      if (!arrayPath.includes('.')) {
        continue;
      }

      // Check for data-deletable-item
      try {
        const $ = cheerio.load(loopContent.trim(), { xmlMode: false });
        const rootElements = $('body').children();

        if (rootElements.length === 0) {
          errors.push(`Empty content inside {{#each ${arrayPath}}} loop`);
        } else if (rootElements.length > 1) {
          errors.push(
            `Content inside {{#each ${arrayPath}}} must be wrapped in a single container with data-deletable-item`,
          );
        } else {
          const container = rootElements.first();
          if (!container.is('[data-deletable-item]')) {
            errors.push(
              `Container in {{#each ${arrayPath}}} is missing 'data-deletable-item' attribute`,
            );
          }
        }
      } catch (error: unknown) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        errors.push(
          `Failed to parse content inside {{#each ${arrayPath}}}: ${errorMessage}`,
        );
      }

      // Check for {{@index}} in data-paths for nested arrays
      this.validateArrayPathing(loopContent, arrayPath, indexVar, errors);
    }
  }

  /**
   * Validate Handlebars syntax by attempting to compile the template
   *
   * @param html The HTML content
   * @param errors Array to collect errors
   */
  private validateHandlebarsSyntax(html: string, errors: string[]): void {
    try {
      // Attempt to compile the template to catch syntax errors
      Handlebars.compile(html);
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      // Provide helpful error messages for common issues
      if (errorMessage.includes('||') || errorMessage.includes('&&')) {
        errors.push(
          `Handlebars syntax error: Logical operators (|| or &&) are not supported in {{#if}} blocks. ` +
            `Use nested {{#if}} blocks or create separate conditions. Error: ${errorMessage}`,
        );
      } else {
        errors.push(`Handlebars syntax error: ${errorMessage}`);
      }
    }
  }

  /**
   * Validate editability contract: all user data expressions must be wrapped in data-editable elements
   *
   * @param html The HTML content
   * @param errors Array to collect errors
   */
  private validateEditabilityContract(html: string, errors: string[]): void {
    try {
      const $ = cheerio.load(html, { xmlMode: false });

      // Extract content inside {{#each}} loops to identify loop variables
      const eachLoopRegex =
        /{{#each\s+[a-zA-Z0-9_.]+(?:\s+as\s+\|([^|]+)\|)?}}([\s\S]*?){{\/each}}/g;
      const loopContents = new Set<string>();
      let loopMatch;

      while ((loopMatch = eachLoopRegex.exec(html)) !== null) {
        loopContents.add(loopMatch[2]);
      }

      // Find all Handlebars expressions
      const expressionRegex = /{{([a-zA-Z0-9_.[\]@]+)}}/g;
      const htmlText = $.html();
      let match;

      while ((match = expressionRegex.exec(htmlText)) !== null) {
        const expression = match[0];
        const path = match[1];

        // Skip Handlebars control structures
        if (
          path.startsWith('#') ||
          path.startsWith('/') ||
          path.startsWith('>')
        ) {
          continue;
        }

        // Skip Handlebars control keywords (else, unless, etc.)
        const controlKeywords = ['else', 'unless'];
        if (controlKeywords.includes(path.toLowerCase())) {
          continue;
        }

        // Skip @index and other special variables
        if (path === '@index' || path.startsWith('@')) {
          continue;
        }

        // Check if this expression is inside a loop
        let isInLoop = false;
        for (const loopContent of loopContents) {
          if (loopContent.includes(expression)) {
            isInLoop = true;
            break;
          }
        }

        // Skip simple variable names only if they're inside a loop (they're loop variables)
        if (isInLoop && !path.includes('.') && !path.includes('[')) {
          continue;
        }

        // Check if this expression is inside a data-editable element
        // We do this by checking if the expression appears in an element with data-editable
        const editableElements = $('[data-editable]');
        let isWrapped = false;

        editableElements.each((_i, el) => {
          const elementHtml = $(el).html() || '';
          if (elementHtml.includes(expression)) {
            isWrapped = true;
            return false; // break
          }
        });

        if (!isWrapped) {
          errors.push(
            `Expression ${expression} is not wrapped in a data-editable element (editability contract violation)`,
          );
        }
      }
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      errors.push(`Failed to validate editability contract: ${errorMessage}`);
    }
  }

  /**
   * Validate Rule of One: each data-editable element should contain exactly one expression
   *
   * @param html The HTML content
   * @param errors Array to collect errors
   */
  private validateRuleOfOne(html: string, errors: string[]): void {
    try {
      const $ = cheerio.load(html, { xmlMode: false });
      const editableElements = $('[data-editable]');

      editableElements.each((_i, el) => {
        const element = $(el);
        const elementHtml = element.html() || '';
        const dataPath = element.attr('data-path');

        // Count data expressions in this element: plain paths and helper
        // calls (e.g. {{formatDate job.start_date}}) with one data path each
        const matchCount = this.countDataExpressions(elementHtml);

        if (matchCount > 1) {
          errors.push(
            `Element with data-path="${dataPath}" contains ${matchCount} expressions, but should contain exactly one (Rule of One violation)`,
          );
        } else if (matchCount === 0) {
          errors.push(
            `Element with data-path="${dataPath}" contains no expressions (should contain exactly one)`,
          );
        }
      });
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      errors.push(`Failed to validate Rule of One: ${errorMessage}`);
    }
  }

  /**
   * Count data expressions in an element's inner HTML.
   * A plain path ({{path}} / {{{path}}}) counts as one. A call to a data
   * helper counts as the number of data paths among its arguments (string
   * literals, numbers and booleans are not data).
   *
   * @param elementHtml Inner HTML of a data-editable element
   * @returns Number of data expressions
   */
  private countDataExpressions(elementHtml: string): number {
    const plainPath = /^[a-zA-Z0-9_.[\]@]+$/;
    const mustacheRegex = /{{{?([^{}]+?)}?}}/g;
    const html = elementHtml.replace(/&quot;/g, '"');
    let count = 0;
    let match;

    while ((match = mustacheRegex.exec(html)) !== null) {
      const body = match[1].trim();

      if (plainPath.test(body)) {
        count++;
        continue;
      }

      const tokens = body.match(/"[^"]*"|'[^']*'|\S+/g) || [];
      if (!DATA_HELPERS.includes(tokens[0] ?? '')) continue;

      count += tokens
        .slice(1)
        .filter(
          (arg) =>
            !/^(["'].*["']|-?\d+(\.\d+)?|true|false|null|undefined)$/.test(arg),
        ).length;
    }

    return count;
  }

  /**
   * Validate that no inline style attributes are used
   * All styling should be in CSS layer, not inline
   *
   * @param html The HTML content
   * @param errors Array to collect errors
   */
  private validateNoInlineStyles(html: string, errors: string[]): void {
    try {
      const $ = cheerio.load(html, { xmlMode: false });
      const elementsWithStyle = $('[style]');

      if (elementsWithStyle.length > 0) {
        elementsWithStyle.each((_i, el) => {
          const element = $(el);
          const tagNameRaw = element.prop('tagName');
          const tagName = tagNameRaw?.toLowerCase() || 'element';
          const styleAttr = element.attr('style');
          errors.push(
            `Inline style attribute found on <${tagName}>: style="${styleAttr}". All styling must be in CSS layer, not inline.`,
          );
        });
      }
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      errors.push(`Failed to validate inline styles: ${errorMessage}`);
    }
  }

  /**
   * Validate data-paths against the schema
   *
   * @param html The HTML content
   * @param sectionName The section name for context
   * @param errors Array to collect errors
   */
  private validateDataPaths(
    html: string,
    sectionName: string,
    errors: string[],
  ): void {
    try {
      const $ = cheerio.load(html, { xmlMode: false });
      const editableElements = $('[data-path]');

      editableElements.each((_i, el) => {
        const element = $(el);
        const dataPath = element.attr('data-path');

        if (!dataPath) return;

        // Skip Handlebars control keywords that might be misdetected as data-paths
        const handlebarsKeywords = [
          'if',
          'else',
          'unless',
          'each',
          'with',
          'lookup',
          'log',
        ];
        if (handlebarsKeywords.includes(dataPath.toLowerCase().trim())) {
          return; // Skip validation for control structures
        }

        // Normalize path by replacing {{@index}} or {{indexVar}} with wildcard
        const normalizedPath = dataPath.replace(/{{[^}]+}}/g, '*');

        // Check if normalized path exists in valid paths
        const matchesPath = (validPath: string, candidate: string): boolean => {
          if (validPath === candidate) return true;
          const validPattern = validPath.replace(/\*/g, '[^.]+');
          return new RegExp(`^${validPattern}$`).test(candidate);
        };

        let isValid = this.VALID_PATHS.some((validPath: string) =>
          matchesPath(validPath, normalizedPath),
        );

        // A data-deletable-item container points at an array item (e.g.
        // experience.*), valid when it is the parent of at least one leaf path
        if (
          !isValid &&
          element.is('[data-deletable-item]') &&
          /(\*|\d+)$/.test(normalizedPath)
        ) {
          const depth = normalizedPath.split('.').length;
          isValid = this.VALID_PATHS.some((validPath: string) => {
            const segments = validPath.split('.');
            return (
              segments.length > depth &&
              matchesPath(segments.slice(0, depth).join('.'), normalizedPath)
            );
          });
        }

        if (!isValid) {
          const suggestions = this.autoFixService.suggestPaths(normalizedPath);
          const suggestionText =
            suggestions.length > 0
              ? ` Did you mean: ${suggestions.slice(0, 3).join(', ')}?`
              : '';

          errors.push(
            `Invalid data-path="${dataPath}" in section '${sectionName}'.${suggestionText}`,
          );
        }
      });
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      errors.push(`Failed to validate data-paths: ${errorMessage}`);
    }
  }
}
