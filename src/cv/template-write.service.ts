import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import Handlebars from 'handlebars';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { getErrorMessage } from '../common/utils/error.utils';
import { CV_SECTION_KEYS } from './cv-fields';
import { CssValidationService } from './css-validation.service';
import { LayoutValidationService } from './layout-validation.service';
import type {
  StyleVariableSection,
  StyleVariables,
} from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCheckService } from './template-check.service';
import {
  MAX_COMPOSED_BYTES,
  TemplateCompositionService,
} from './template-composition.service';
import { SceneBakeService } from './scene-bake.service';
import { hasPhotoSpot } from './template-binder';
import {
  findUnsafeMarkup,
  findUnsafeStyleValues,
  MAX_TEMPLATE_BYTES,
  parseCostProblem,
} from './template-safety';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';
import {
  checkPersonaPhoto,
  parsePersonaFile,
  toStoredPersona,
  type PersonaFileValue,
} from './sample-cv/template-persona';

/** Namespace of the advisory lock that serializes writes to one template across instances. */
export const TEMPLATE_WRITE_LOCK_NAMESPACE = 41_208;

const WRITE_TX_TIMEOUT_MS = 30_000;

/** scene.js has its own cap: it is not counted in MAX_TEMPLATE_BYTES. */
export const MAX_SCENE_BYTES = 64 * 1024;
/** Scene checks run Chrome, so one user gets this many in a rolling hour. */
export const SCENE_CHECKS_PER_HOUR = 30;
/** Under the render cap on the baked pictures, so later 3D settings have room. */
export const SCENE_CHECK_MAX_BYTES = 700 * 1024;
const HOUR_MS = 60 * 60 * 1000;

export interface WriteFileResult {
  warnings: string[];
}

const PAGE_DEFAULTS = {
  margin_top: '15mm',
  margin_bottom: '15mm',
  margin_left: '15mm',
  margin_right: '15mm',
  allow_section_breaks: true,
  allow_item_breaks: false,
};

const SECTION_FILE = /^sections\/([a-z_]+)\.(hbs|css)$/;
const CSS_HINT = 'Fix these issues and try again.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Handlebars syntax errors, which would otherwise surface only at render. */
function handlebarsErrors(source: string): string[] {
  // The safety check refuses it, and parsing it is the slow part
  if (parseCostProblem(source)) return [];
  try {
    Handlebars.parse(source);
    return [];
  } catch (error) {
    const message = getErrorMessage(error);
    return [
      message.includes('||') || message.includes('&&')
        ? `Handlebars syntax error: Logical operators (|| or &&) are not supported in {{#if}} blocks. Use nested {{#if}} blocks or separate conditions. Error: ${message}`
        : `Handlebars syntax error: ${message}`,
    ];
  }
}

/**
 * persona.json as the file view; null for blank or `{}`, which clear it. Else
 * a BadRequestException names every problem.
 */
function parsePersonaContent(content: string): PersonaFileValue | null {
  if (content.trim() === '') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    throw new BadRequestException(
      `persona.json must be valid JSON: ${getErrorMessage(error)}`,
    );
  }
  if (isRecord(raw) && Object.keys(raw).length === 0) return null;
  const parsed = parsePersonaFile(raw);
  if ('problems' in parsed) {
    throw new BadRequestException(
      `Persona validation failed.

Errors:
${numbered(parsed.problems)}

Fix these issues and try again.`,
    );
  }
  return parsed.value;
}

/** The refusal of a write that takes a template over the size limit. */
function tooLarge(size: number, file: string): BadRequestException {
  return new BadRequestException(
    `The template would be ${Math.ceil(size / 1024)} KB with this write, over the ${MAX_TEMPLATE_BYTES / 1024} KB limit for a whole template. Shorten ${file} or remove content from other files, then try again.`,
  );
}

/** The refusal of a scene that failed its check, in the shape of the other validators. */
function sceneFailed(
  error: string,
  advice = 'Fix scene.js and write it again.',
): BadRequestException {
  return new BadRequestException(
    `Scene check failed.\n\nErrors:\n${numbered([error])}\n\n${advice}`,
  );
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
        page.allow_section_breaks ?? page.allowSectionBreaks ?? true,
      allow_item_breaks:
        page.allow_item_breaks ?? page.allowItemBreaks ?? false,
    },
  };
}

/**
 * The one place template content is written: layout.hbs, styles.css,
 * variables.json, sections/<key>.hbs|.css, scene.js and persona.json. Checks the owner,
 * refuses unsafe or unparsable files, keeps the whole template under the size
 * limit, stores it, then schedules the thumbnail and the stored check. How the
 * markup is written is the author's choice: the binder adds the editing wiring
 * and the check proves that every field shows. scene.js is the three.js scene
 * of a 3D template: it is baked once, untrusted and before the transaction,
 * and only stored if that works. Callers serialize writes per template, since
 * the JSON columns are read and rewritten whole.
 */
@Injectable()
export class TemplateWriteService {
  /** Times of the scene checks of each user in the last hour, per instance. */
  private readonly sceneChecks = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly layoutValidation: LayoutValidationService,
    private readonly cssValidation: CssValidationService,
    private readonly styleGeneration: StyleGenerationService,
    private readonly thumbnails: ThumbnailDebounceService,
    private readonly check: TemplateCheckService,
    private readonly logger: LoggerService,
    private readonly composition: TemplateCompositionService,
    @Optional() private readonly sceneBake?: SceneBakeService,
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
    if (file === 'persona.json') {
      await this.storePersona(templateId, userId, this.personaOfFile(content));
      return { warnings: [] };
    }

    // A bake takes seconds, so it runs before the lock and the transaction
    if (file === 'scene.js') await this.checkScene(templateId, userId, content);

    // The columns are read and rewritten whole, so two chats on one template
    // on two instances would lose one write. The lock makes the second wait.
    const result = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(${TEMPLATE_WRITE_LOCK_NAMESPACE}::int, hashtext(${templateId}))
        `;
        return this.writeLocked(tx, templateId, userId, file, content);
      },
      // Prisma's 5 s default also counts the wait for the lock, so a write
      // behind another one would fail for no reason
      { timeout: WRITE_TX_TIMEOUT_MS },
    );

    this.scheduleThumbnails(templateId);
    return result;
  }

  /**
   * Stores a persona with its own photo (the form of persona.json with a
   * photo_source), for the try script: agents cannot write one through
   * writeFile. Same owner checks and lock as writeFile.
   */
  async writePersona(
    templateId: string,
    userId: string,
    content: string,
    photo: Buffer,
  ): Promise<WriteFileResult> {
    const parsed = parsePersonaContent(content);
    if (!parsed || !('photo_source' in parsed)) {
      throw new BadRequestException(
        'writePersona stores a persona with a photo_source; the persona given has none.',
      );
    }
    const problems = await checkPersonaPhoto(photo);
    if (problems.length > 0) {
      throw new BadRequestException(
        `Persona photo check failed.

Errors:
${numbered(problems)}

Fix these issues and try again.`,
      );
    }
    await this.storePersona(
      templateId,
      userId,
      toStoredPersona(parsed, photo) as unknown as Prisma.InputJsonValue,
    );
    return { warnings: [] };
  }

  /**
   * persona.json from an agent: a built-in persona or a written one that
   * borrows a portrait; blank or `{}` clears it. A persona with its own photo
   * needs the photo bytes, which a file write cannot carry.
   */
  private personaOfFile(
    content: string,
  ): Prisma.InputJsonValue | typeof Prisma.DbNull {
    const parsed = parsePersonaContent(content);
    if (!parsed) return Prisma.DbNull;
    if ('photo_source' in parsed) {
      throw new BadRequestException(
        'persona.json cannot carry a photo of its own here. Borrow the portrait of a built-in persona with "photo": "<id>" instead of photo_source (the ids are listed in /skills/template/references/personas.md).',
      );
    }
    return toStoredPersona(parsed) as unknown as Prisma.InputJsonValue;
  }

  /**
   * Sets or clears the template's sample persona. It has its own size cap, so
   * it is outside MAX_TEMPLATE_BYTES, and the check ignores it, so the stored
   * check stays. The images show a different person, so they are regenerated.
   */
  private async storePersona(
    templateId: string,
    userId: string,
    stored: Prisma.InputJsonValue | typeof Prisma.DbNull,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(${TEMPLATE_WRITE_LOCK_NAMESPACE}::int, hashtext(${templateId}))
        `;
        const template = await tx.template.findUnique({
          where: { id: templateId },
          select: { auth0_user_id: true, is_public: true },
        });
        this.assertCanWrite(template, templateId, userId);
        await tx.template.update({
          where: { id: templateId },
          data: { sample_persona: stored },
        });
      },
      { timeout: WRITE_TX_TIMEOUT_MS },
    );
    this.scheduleThumbnails(templateId);
  }

  private scheduleThumbnails(templateId: string): void {
    try {
      this.thumbnails.scheduleTemplateThumbnailGeneration(templateId, () =>
        this.check.checkAndStore(templateId),
      );
    } catch (error) {
      this.logger.warn(
        `Could not schedule a thumbnail for ${templateId}: ${getErrorMessage(error)}`,
      );
    }
  }

  private async writeLocked(
    tx: Prisma.TransactionClient,
    templateId: string,
    userId: string,
    file: string,
    content: string,
  ): Promise<WriteFileResult> {
    const template = await tx.template.findUnique({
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
    this.assertCanWrite(template, templateId, userId);

    if (file === 'scene.js') {
      // Checked before the transaction; it has its own cap, outside the template total
      await tx.template.update({
        where: { id: templateId },
        data: {
          scene_js: content.trim() === '' ? null : content,
          check_report: Prisma.DbNull,
          checked_at: null,
        },
      });
      return { warnings: [] };
    }

    // Before the checks below, which all read the file and cannot let it pass
    const written = Buffer.byteLength(content);
    if (written > MAX_TEMPLATE_BYTES) throw tooLarge(written, file);

    const sections = { ...(template.sections as Record<string, string>) };
    const sectionCss = { ...(template.section_css as Record<string, string>) };
    const styleVariables =
      template.style_variables as unknown as StyleVariables;
    const result: WriteFileResult = { warnings: [] };
    const data: Record<string, unknown> = {};
    const sectionFile = SECTION_FILE.exec(file);
    const key = sectionFile?.[1] ?? '';

    if (file === 'layout.hbs') {
      const errors = [
        ...this.layoutValidation.validateLayout(content).errors,
        ...handlebarsErrors(content),
      ];
      if (errors.length > 0) {
        throw new BadRequestException(
          `Layout validation failed:\n\n${numbered(errors)}\n\nFix these issues and try again.`,
        );
      }
      data.layout_html = content;
    } else if (file === 'styles.css') {
      result.warnings = this.validateCss(
        content,
        styleVariables,
        'Global CSS validation failed.',
        Object.values(sectionCss),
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
          [
            template.global_css,
            ...Object.entries(sectionCss)
              .filter(([name]) => name !== key)
              .map(([, css]) => css),
          ],
        );
        sectionCss[key] = content;
        data.section_css = sectionCss;
      } else {
        const errors = [
          ...handlebarsErrors(content),
          ...findUnsafeMarkup(content),
        ];
        if (errors.length > 0) {
          throw new BadRequestException(
            `Validation failed for ${file}.\n\nErrors:\n${numbered(errors)}\n\nFix these issues and try again.`,
          );
        }
        sections[key] = content;
        data.sections = sections;
      }
    } else {
      throw new BadRequestException(
        `Error: '${file}' is not a template file. Writable files: layout.hbs, styles.css, variables.json, scene.js, persona.json, sections/<key>.hbs and sections/<key>.css, where <key> is one of ${CV_SECTION_KEYS.join(', ')}.`,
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
    if (size > MAX_TEMPLATE_BYTES) throw tooLarge(size, file);

    if (data.layout_html !== undefined || data.sections !== undefined) {
      const layout =
        typeof data.layout_html === 'string'
          ? data.layout_html
          : template.layout_html;
      // A section placed many times is copied into each place, so a small
      // template can compose to a page too big to render
      const composed = Buffer.byteLength(
        this.composition.composeFromParts(layout, sections),
      );
      if (composed > MAX_COMPOSED_BYTES) {
        throw new BadRequestException(
          `The layout and sections compose to ${Math.ceil(composed / 1024)} KB once each section is placed, over the ${MAX_COMPOSED_BYTES / 1024} KB limit. Place large sections fewer times in layout.hbs or shorten ${file}, then try again.`,
        );
      }
      data.has_photo_spot = hasPhotoSpot(layout, sections);
    }

    // The old check describes content that is gone; the debounced check stores a new one
    await tx.template.update({
      where: { id: templateId },
      data: { ...data, check_report: Prisma.DbNull, checked_at: null } as never,
    });
    return result;
  }

  /** Refuses a missing, foreign or public template, as the write and the scene check both must. */
  private assertCanWrite<
    T extends { auth0_user_id: string | null; is_public: boolean },
  >(
    template: T | null,
    templateId: string,
    userId: string,
  ): asserts template is T {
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
  }

  /**
   * Draws the scene once, as untrusted code, so a scene that does not run or
   * draws too much is refused with what to fix. Empty content removes the 3D
   * and needs no check.
   */
  private async checkScene(
    templateId: string,
    userId: string,
    content: string,
  ): Promise<void> {
    if (content.trim() === '') return;
    const bytes = Buffer.byteLength(content);
    if (bytes > MAX_SCENE_BYTES) {
      throw new BadRequestException(
        `scene.js is ${Math.ceil(bytes / 1024)} KB, over the ${MAX_SCENE_BYTES / 1024} KB limit. Shorten it and write it again.`,
      );
    }
    if (!this.sceneBake) {
      throw new BadRequestException(
        '3D scenes cannot be checked on this server, so scene.js was not saved.',
      );
    }
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, is_public: true, style_variables: true },
    });
    this.assertCanWrite(template, templateId, userId);
    this.countSceneCheck(userId);

    // A seed's exact code (a copy started from Horizon, Cosmos or Hologrid) is
    // ours and renders trusted, so it is checked the same way
    const shipped =
      (await this.prisma.template.count({
        where: { seed_key: { not: null }, scene_js: content },
      })) > 0;
    let baked: Awaited<ReturnType<SceneBakeService['bake']>>;
    try {
      baked = await this.sceneBake.bake(content, template.style_variables, {
        scale: 1,
        untrusted: !shipped,
      });
    } catch (error) {
      throw sceneFailed(getErrorMessage(error));
    }

    const spots = Object.entries(baked);
    const total = spots.reduce((sum, [, spot]) => sum + spot.url.length, 0);
    if (total > SCENE_CHECK_MAX_BYTES) {
      const lines = spots.map(
        ([name, spot]) =>
          `   ${name}: ${spot.width}x${spot.height}, ${spot.as}, ${Math.ceil(spot.url.length / 1024)} KB`,
      );
      throw sceneFailed(
        `The pictures add up to ${Math.ceil(total / 1024)} KB, over the ${SCENE_CHECK_MAX_BYTES / 1024} KB limit for a saved scene. Each spot:\n${lines.join('\n')}`,
        "Use format: 'jpeg' for large or full-page spots, and draw fewer or smaller spots, then write scene.js again.",
      );
    }
  }

  /** Counts a check that reaches the bake, or refuses it when the hour is used up. */
  private countSceneCheck(userId: string): void {
    const now = Date.now();
    const recent = (this.sceneChecks.get(userId) ?? []).filter(
      (at) => now - at < HOUR_MS,
    );
    if (recent.length >= SCENE_CHECKS_PER_HOUR) {
      this.sceneChecks.set(userId, recent);
      const minutes = Math.max(
        1,
        Math.ceil((recent[0] + HOUR_MS - now) / 60_000),
      );
      throw new BadRequestException(
        `${recent.length} scene checks were made in the last hour, which is the limit. Another is allowed in about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
      );
    }
    recent.push(now);
    this.sceneChecks.set(userId, recent);
  }

  /** The CSS warnings, or a BadRequestException naming the errors. */
  private validateCss(
    css: string,
    styleVariables: StyleVariables,
    heading: string,
    otherCss: string[],
  ): string[] {
    const validation = this.cssValidation.validateCss(
      css,
      styleVariables,
      otherCss,
    );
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
        )}\n\nFix these issues and try again. Write keys with underscores, such as font_size and margin_top: the CSS name turns them into hyphens.`,
      );
    }
    return this.styleGeneration.normalizeStyleVariables(variables);
  }
}
