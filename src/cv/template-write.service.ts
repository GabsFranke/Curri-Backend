import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { getErrorMessage } from '../common/utils/error.utils';
import { AutoFixService } from './auto-fix.service';
import { CV_SECTION_KEYS } from './cv-fields';
import { CssValidationService } from './css-validation.service';
import { LayoutValidationService } from './layout-validation.service';
import { SectionValidationService } from './section-validation.service';
import type {
  StyleVariableSection,
  StyleVariables,
} from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCheckService } from './template-check.service';
import { findUnsafeStyleValues } from './template-safety';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';

/** All the text of a template, layout, sections, CSS and variables together. */
export const MAX_TEMPLATE_BYTES = 200 * 1024;

export interface WriteFileResult {
  appliedFixes: string[];
  warnings: string[];
}

const PAGE_DEFAULTS = {
  margin_top: '15mm',
  margin_bottom: '15mm',
  margin_left: '15mm',
  margin_right: '15mm',
  allow_section_breaks: 'true',
  allow_item_breaks: 'false',
};

const SECTION_FILE = /^sections\/([a-z_]+)\.(hbs|css)$/;
const CSS_HINT =
  'Fix these issues and try again. Remember: all themeable values must use CSS variables from style_variables.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numbered(items: string[]): string {
  return items.map((item, i) => `${i + 1}. ${item}`).join('\n');
}

/** The page defaults a template gets when it names none. */
function withPageDefaults(layout: StyleVariableSection): StyleVariableSection {
  const page = layout.page;
  if (!isRecord(page)) {
    return { ...layout, page: { ...PAGE_DEFAULTS } };
  }
  return {
    ...layout,
    page: {
      ...page,
      margin_top: page.margin_top ?? page.marginTop ?? '15mm',
      margin_bottom: page.margin_bottom ?? page.marginBottom ?? '15mm',
      margin_left: page.margin_left ?? page.marginLeft ?? '15mm',
      margin_right: page.margin_right ?? page.marginRight ?? '15mm',
      allow_section_breaks:
        page.allow_section_breaks ?? page.allowSectionBreaks ?? 'true',
      allow_item_breaks:
        page.allow_item_breaks ?? page.allowItemBreaks ?? 'false',
    },
  };
}

/**
 * The one place template content is written: layout.hbs, styles.css,
 * variables.json and sections/<key>.hbs|.css. Checks the owner, validates the
 * file, keeps the whole template under the size limit, stores it, then
 * schedules the thumbnail and the stored check. Callers serialize writes per
 * template, since the JSON columns are read and rewritten whole.
 */
@Injectable()
export class TemplateWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly layoutValidation: LayoutValidationService,
    private readonly autoFix: AutoFixService,
    private readonly sectionValidation: SectionValidationService,
    private readonly cssValidation: CssValidationService,
    private readonly styleGeneration: StyleGenerationService,
    private readonly thumbnails: ThumbnailDebounceService,
    private readonly check: TemplateCheckService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * @throws NotFoundException, ForbiddenException, or BadRequestException whose
   * message tells the author what to fix.
   */
  async writeFile(
    templateId: string,
    userId: string,
    file: string,
    content: string,
  ): Promise<WriteFileResult> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: {
        auth0_user_id: true,
        is_public: true,
        layout_html: true,
        sections: true,
        global_css: true,
        section_css: true,
        style_variables: true,
      },
    });
    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }
    if (template.auth0_user_id !== userId) {
      this.logger.warn(
        `User ${userId} attempted to modify template ${templateId} owned by ${template.auth0_user_id}`,
      );
      throw new ForbiddenException(
        'You do not have permission to modify this template',
      );
    }
    if (template.is_public) {
      this.logger.warn(
        `User ${userId} attempted to modify public template ${templateId}`,
      );
      throw new ForbiddenException(
        'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
      );
    }

    const sections = { ...(template.sections as Record<string, string>) };
    const sectionCss = { ...(template.section_css as Record<string, string>) };
    const styleVariables =
      template.style_variables as unknown as StyleVariables;
    const result: WriteFileResult = { appliedFixes: [], warnings: [] };
    const data: Record<string, unknown> = {};
    const sectionFile = SECTION_FILE.exec(file);
    const key = sectionFile?.[1] ?? '';

    if (file === 'layout.hbs') {
      const validation = this.layoutValidation.validateLayout(content);
      if (!validation.isValid) {
        throw new BadRequestException(
          `Layout validation failed:\n\n${numbered(validation.errors)}\n\nFix these issues and try again.`,
        );
      }
      data.layout_html = content;
    } else if (file === 'styles.css') {
      result.warnings = this.validateCss(
        content,
        styleVariables,
        'Global CSS validation failed.',
      );
      data.global_css = content;
    } else if (file === 'variables.json') {
      data.style_variables = this.parseVariables(content);
    } else if (sectionFile && CV_SECTION_KEYS.includes(key)) {
      if (sectionFile[2] === 'css') {
        result.warnings = this.validateCss(
          content,
          styleVariables,
          `Section CSS validation failed for "${key}".`,
        );
        sectionCss[key] = content;
        data.section_css = sectionCss;
      } else {
        const fixed = this.autoFix.autoFix(content, key);
        const validation = this.sectionValidation.validateSection(
          key,
          fixed.html,
        );
        result.appliedFixes = fixed.appliedFixes;
        result.warnings = validation.warnings ?? [];
        if (!validation.isValid) {
          throw new BadRequestException(
            `Validation failed for ${file}.\n\nErrors:\n${numbered(validation.errors)}` +
              (result.appliedFixes.length
                ? `\n\nAuto-fixes applied:\n${numbered(result.appliedFixes)}`
                : '') +
              (result.warnings.length
                ? `\n\nWarnings:\n${numbered(result.warnings)}`
                : '') +
              '\n\nFix these issues and try again.',
          );
        }
        sections[key] = fixed.html;
        data.sections = sections;
      }
    } else {
      throw new BadRequestException(
        `Error: '${file}' is not a template file. Writable files: layout.hbs, styles.css, variables.json, sections/<key>.hbs and sections/<key>.css, where <key> is one of ${CV_SECTION_KEYS.join(', ')}.`,
      );
    }

    const size = Buffer.byteLength(
      JSON.stringify({
        layout_html: template.layout_html,
        global_css: template.global_css,
        style_variables: template.style_variables,
        sections,
        section_css: sectionCss,
        ...data,
      }),
    );
    if (size > MAX_TEMPLATE_BYTES) {
      throw new BadRequestException(
        `The template would be ${Math.ceil(size / 1024)} KB with this write, over the ${MAX_TEMPLATE_BYTES / 1024} KB limit for a whole template. Shorten ${file} or remove content from other files, then try again.`,
      );
    }

    await this.prisma.template.update({
      where: { id: templateId },
      data: data as never,
    });

    try {
      this.thumbnails.scheduleTemplateThumbnailGeneration(templateId, () =>
        this.check.checkAndStore(templateId),
      );
    } catch (error) {
      this.logger.warn(
        `Could not schedule a thumbnail for ${templateId}: ${getErrorMessage(error)}`,
      );
    }
    return result;
  }

  /** The CSS warnings, or a BadRequestException naming the errors. */
  private validateCss(
    css: string,
    styleVariables: StyleVariables,
    heading: string,
  ): string[] {
    const validation = this.cssValidation.validateCss(css, styleVariables);
    if (!validation.isValid) {
      throw new BadRequestException(
        `${heading}\n\nErrors:\n${numbered(validation.errors.map((e) => e.message))}\n\n${CSS_HINT}`,
      );
    }
    return validation.warnings ?? [];
  }

  /** The variables with page defaults filled in and dotted keys nested. */
  private parseVariables(content: string): StyleVariables {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      throw new BadRequestException(
        `variables.json must be valid JSON: ${getErrorMessage(error)}`,
      );
    }
    if (!isRecord(parsed)) {
      throw new BadRequestException(
        'variables.json must be a JSON object with typography, colors and layout.',
      );
    }
    const variables = {
      ...parsed,
      layout: isRecord(parsed.layout)
        ? withPageDefaults(parsed.layout as StyleVariableSection)
        : parsed.layout,
    } as unknown as StyleVariables;
    if (!this.styleGeneration.isValidStyleVariables(variables)) {
      const unsafe = findUnsafeStyleValues(variables);
      throw new BadRequestException(
        `Style variables validation failed.\n\nErrors:\n${numbered(
          unsafe.length > 0
            ? unsafe
            : [
                'Invalid style variables structure. Must have typography, colors, and layout sections.',
              ],
        )}\n\nFix these issues and try again. Ensure all variable keys use consistent naming (hyphens, not underscores).`,
      );
    }
    return this.styleGeneration.normalizeStyleVariables(variables);
  }
}
