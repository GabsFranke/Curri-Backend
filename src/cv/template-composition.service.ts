import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import Handlebars from 'handlebars';
import { PrismaService } from '../database/prisma.service';
import { HandlebarsService } from './handlebars.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { LoggerService } from '../logger/logger.service';
import { CV_SECTION_KEYS } from './cv-fields';
import { bindTemplateSource } from './template-binder';

/** Every section a layout can place, in the order of the default outline. */
const SECTION_KEYS = CV_SECTION_KEYS;

/** A layout's section placeholder: {{#> section "experience"}}{{/section}}. */
const PLACEHOLDER = new RegExp(
  `\\{\\{#>\\s*section\\s+"(${SECTION_KEYS.join('|')})"\\s*\\}\\}\\{\\{\\/section\\}\\}`,
  'g',
);

/**
 * The most a composed layout may weigh. A placeholder repeated over a large
 * section multiplies it (107 KB stored composed to 57.8 MB), and every later
 * step, the binder, the compile and the render, works on the whole string.
 */
export const MAX_COMPOSED_BYTES = 256 * 1024;

/** Composed templates kept by id (least recently used). */
const MAX_CACHED = 200;

/**
 * One thing that may sit between two sections of a run: whitespace or a comment.
 * A comment opened with {{!-- ends where Handlebars ends it, at the first --}}
 * or --~}}, its opening dashes included: {{!--}} is a whole comment, and a
 * {{!-- with no such close is not one.
 */
const RUN_GAP_ITEM =
  /\s+|<!--[\s\S]*?-->|\{\{!(?=--)[\s\S]*?--~?\}\}|\{\{!(?!--)[^}]*\}\}/y;

/**
 * Whether two sections with this gap between them can form a run. Only
 * whitespace and comments may sit in it, read one item at a time: one regex over
 * the whole gap would, on failing, try every way of dividing the comments, which
 * at least doubles with each comment.
 *
 * It must also parse alone. A run moves the gap into a partial with the next
 * section and Handlebars reads tags inside an HTML comment, so a block opened
 * here and closed elsewhere would stop the page compiling. A gap is a slice of
 * a layout that saving has already parsed, so this adds at most one more parse.
 */
function isRunGap(gap: string): boolean {
  RUN_GAP_ITEM.lastIndex = 0;
  while (RUN_GAP_ITEM.lastIndex < gap.length) {
    if (!RUN_GAP_ITEM.test(gap)) return false;
  }
  try {
    Handlebars.parse(gap);
    return true;
  } catch {
    return false;
  }
}

export interface ComposedTemplate {
  html: string;
  css: string;
  variables: StyleVariables;
  /** The template's three.js scene file, if it has one. */
  scene_js?: string | null;
  /** True for a seed template's scene (shipped with the app); a user's scene is not trusted. */
  scene_trusted?: boolean;
  /**
   * The stored `has_photo_spot` of the template. It tells a render to read the
   * photo first; the rendered output still decides whether a photo is shown.
   */
  has_photo_spot?: boolean;
  metadata: {
    emptySections: string[];
    undefinedVariables: string[];
  };
}

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

@Injectable()
export class TemplateCompositionService {
  private readonly logger = new LoggerService();

  // Keyed by template id and the row's updated_at. updated_at is read on every
  // call, so a saved template is never served from here stale, on any instance.
  private readonly cache = new Map<
    string,
    { version: number; composed: ComposedTemplate; baseCss: string }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly handlebarsService: HandlebarsService,
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  /**
   * A scene is trusted when it is a seed's (shipped with the app), or the
   * exact code of one, as in a user's copy of a seed: the same code is as safe
   * in either row. Any change to it makes it the user's code.
   */
  private async isShippedScene(template: {
    seed_key: string | null;
    scene_js: string | null;
  }): Promise<boolean> {
    if (template.seed_key != null) return true;
    const seeds = await this.prisma.template.count({
      where: { seed_key: { not: null }, scene_js: template.scene_js },
    });
    return seeds > 0;
  }

  /**
   * Compose a template by combining layout, sections, and CSS layers
   * @param templateId The template ID to compose
   * @returns The composed template with HTML, CSS, variables, and metadata
   */
  async composeTemplate(templateId: string): Promise<ComposedTemplate> {
    this.logger.log(`Composing template: ${templateId}`);

    // 1. The revision first: a hit is served without reading the whole row
    const revision = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { updated_at: true },
    });
    if (!revision) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }
    const cached = this.cache.get(templateId);
    if (cached && cached.version === this.versionOf(revision)) {
      this.cache.delete(templateId);
      this.cache.set(templateId, cached);
      return cached.composed;
    }

    // Load template with all components. The version is the row's own, so a
    // save between the two reads is cached under the content it has.
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
    });
    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }
    const version = this.versionOf(template);

    // 2. Replace section placeholders with wrapped content
    const sections = (template.sections as Record<string, string>) || {};
    const emptySections = SECTION_KEYS.filter(
      (name) => !sections[name] || sections[name].trim() === '',
    );
    const html = this.composeFromParts(template.layout_html || '', sections);
    const htmlBytes = Buffer.byteLength(html);
    if (htmlBytes > MAX_COMPOSED_BYTES) {
      throw new UnprocessableEntityException({
        message: `The template composes to ${Math.ceil(htmlBytes / 1024)} KB, over the ${MAX_COMPOSED_BYTES / 1024} KB limit. A section placed many times multiplies its size: place it fewer times or shorten it.`,
        code: 'TEMPLATE_RENDER_FAILED',
      });
    }

    // 3. Combine CSS layers
    const styleVariables =
      template.style_variables as unknown as StyleVariables;
    const css = this.composeCss(
      styleVariables,
      template.global_css || '',
      (template.section_css as unknown as Record<string, string>) || {},
    );

    // 4. Validate composition
    const validation = this.validateComposition(html, css, styleVariables);

    // 5. Return composed template
    const composed: ComposedTemplate = {
      html,
      css,
      variables: styleVariables,
      scene_js: template.scene_js ?? null,
      has_photo_spot: template.has_photo_spot,
      ...(template.scene_js
        ? { scene_trusted: await this.isShippedScene(template) }
        : {}),
      metadata: {
        emptySections,
        undefinedVariables: validation.errors
          .filter((err) => err.includes('undefined variable'))
          .map((err) => {
            // Extract variable name from error message
            const match = err.match(/variable ['"]([^'"]+)['"]/);
            return match ? match[1] : '';
          })
          .filter((v) => v !== ''),
      },
    };
    if (version !== null) {
      this.cache.delete(templateId);
      if (this.cache.size >= MAX_CACHED) {
        this.cache.delete(this.cache.keys().next().value as string);
      }
      this.cache.set(templateId, {
        version,
        composed,
        baseCss: this.baseCssOf(template),
      });
    }
    return composed;
  }

  /** The row's updated_at in ms, or null when it has none to key the cache by. */
  private versionOf(row: { updated_at?: unknown }): number | null {
    return row.updated_at instanceof Date ? row.updated_at.getTime() : null;
  }

  /** Global CSS and section CSS only: no font imports, CSS variables or A4 constraints. */
  private baseCssOf(template: {
    global_css: string | null;
    section_css: unknown;
  }): string {
    const sectionCss = (template.section_css as Record<string, string>) || {};
    return [template.global_css || '', ...Object.values(sectionCss)]
      .filter((layer) => layer.trim() !== '')
      .join('\n\n');
  }

  /**
   * The CSS a composed template carries: font imports, the style variables as
   * CSS variables, the global CSS and every section's CSS, in that order.
   * A4 constraints are NOT included: they are preview-specific and the
   * frontend adds them at render time, so page margins can change without
   * composing the template again.
   */
  composeCss(
    styleVariables: StyleVariables,
    globalCss: string,
    sectionCss: Record<string, string>,
  ): string {
    const fontImports =
      this.styleGenerationService.generateFontImports(styleVariables);
    const cssVariables =
      this.styleGenerationService.generateCssFromVariables(styleVariables);

    const cssLayers = [
      fontImports,
      cssVariables,
      globalCss,
      ...Object.values(sectionCss),
    ];

    return cssLayers.filter((layer) => layer.trim() !== '').join('\n\n');
  }

  /**
   * Compose layout and section source into one Handlebars template, without
   * the database. The editing attributes are added here, to each part, so
   * stored source stays as written and every template gets the same wiring.
   */
  composeFromParts(
    layoutHtml: string,
    sections: Record<string, string>,
  ): string {
    const bound: Record<string, string> = {};
    for (const [name, content] of Object.entries(sections)) {
      bound[name] =
        typeof content === 'string' ? bindTemplateSource(content) : '';
    }
    return this.composeSections(bindTemplateSource(layoutHtml), bound);
  }

  /**
   * Put each section's content in place of its placeholder, wrapped in
   * render_section (which hides it when it is off or empty). Placeholders
   * with only whitespace or comments between them form a run, one column's
   * sections: each section of a run becomes an inline partial, and the run
   * renders them through ordered_sections, in the CV's section_order. With
   * no section_order a run renders in the layout's order, as before. A run
   * keeps the text between its sections with the section that follows it.
   * Its partials carry the run's index, so a section placed in two runs
   * renders each run's own content.
   */
  private composeSections(
    layout: string,
    sections: Record<string, string>,
  ): string {
    const wrap = (name: string) => {
      const content = sections[name] || '';
      // Escaping is not needed: the content is concatenated, never passed to String.replace().
      return `{{#render_section "${name}"}}${content.trim() === '' ? '' : content}{{/render_section}}`;
    };

    const runs: RegExpExecArray[][] = [];
    for (const match of layout.matchAll(PLACEHOLDER)) {
      const run = runs[runs.length - 1];
      const previous = run?.[run.length - 1];
      const between = previous
        ? layout.slice(previous.index + previous[0].length, match.index)
        : null;
      const joins =
        between !== null &&
        isRunGap(between) &&
        !run.some((item) => item[1] === match[1]);
      if (joins) run.push(match);
      else runs.push([match]);
    }

    let html = '';
    let cursor = 0;
    runs.forEach((run, runIndex) => {
      html += layout.slice(cursor, run[0].index);
      if (run.length === 1) {
        html += wrap(run[0][1]);
      } else {
        run.forEach((match, i) => {
          const before =
            i === 0
              ? ''
              : layout.slice(
                  run[i - 1].index + run[i - 1][0].length,
                  match.index,
                );
          html += `{{#*inline "cv_section_${match[1]}_${runIndex}"}}${before}${wrap(match[1])}{{/inline}}`;
        });
        const keys = run.map((match) => match[1]).join(',');
        html += `{{#each (ordered_sections "${keys}" ${runIndex})}}{{> (lookup . "partial") ..}}{{/each}}`;
      }
      const last = run[run.length - 1];
      cursor = last.index + last[0].length;
    });
    return html + layout.slice(cursor);
  }

  /**
   * Validate a composed template
   * @param html The composed HTML
   * @param css The composed CSS
   * @param variables The style variables
   * @returns Validation result with errors and warnings
   */
  validateComposition(
    html: string,
    css: string,
    variables: StyleVariables,
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // 1. Check for empty sections (warn if any)
    const emptySectionMatches = html.match(
      /{{#render_section "([^"]+)"}}{{\/render_section}}/g,
    );
    if (emptySectionMatches) {
      emptySectionMatches.forEach((match) => {
        const sectionName = match.match(/"([^"]+)"/)?.[1];
        if (sectionName) {
          warnings.push(`Section "${sectionName}" is empty`);
        }
      });
    }

    // 2. Validate CSS variables are defined
    const flattenedVariables =
      this.styleGenerationService['flattenStyleVariables'](variables);
    const definedVariables = new Set(Object.keys(flattenedVariables));

    // Extract all var(--name) references from CSS
    const varRegex = /var\(--([a-zA-Z0-9-_]+)\)/g;
    let match;
    const usedVariables = new Set<string>();

    while ((match = varRegex.exec(css)) !== null) {
      usedVariables.add(match[1]);
    }

    // Check for undefined variables
    for (const varName of usedVariables) {
      if (!definedVariables.has(varName)) {
        errors.push(
          `CSS uses undefined variable '--${varName}'. Define it in style_variables.`,
        );
      }
    }

    // 3. Validate final Handlebars compiles
    try {
      // Try to compile the template (without data, just syntax check)
      this.handlebarsService.compile(html, {});
    } catch (error) {
      errors.push(
        `Handlebars compilation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Get base CSS for a template (without CSS variables or A4 constraints).
   * Used for PDF generation where variables are generated fresh from CV customizations.
   * @param templateId The template ID
   * @returns Base CSS (global + section CSS only)
   */
  async getBaseCss(templateId: string): Promise<string> {
    this.logger.log(`Getting base CSS for template: ${templateId}`);

    const revision = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { updated_at: true },
    });
    if (!revision) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }
    const cached = this.cache.get(templateId);
    if (cached && cached.version === this.versionOf(revision)) {
      return cached.baseCss;
    }

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { global_css: true, section_css: true },
    });
    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }
    return this.baseCssOf(template);
  }
}
