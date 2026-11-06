import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { HandlebarsService } from './handlebars.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import {
  buildCheckFixture,
  buildEmptyCv,
  CHECK_PAGE_WIDTH,
  classifyValue,
  deleteTargetMessage,
  failureMessage,
  isRealItemPath,
  photoFailureMessage,
  VALUE_PATTERN,
  worstOf,
} from './template-check.util';
import type {
  ExpectedValue,
  FieldReport,
  Observation,
  PhotoStatus,
} from './template-check.util';
import { CV_LEAF_FIELDS, CV_PHOTO_FIELD } from './cv-fields';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';

export interface TemplateParts {
  layout_html: string;
  sections: Record<string, string>;
  global_css: string;
  section_css: Record<string, string>;
  style_variables: StyleVariables;
}

export interface TemplateCheckReport {
  passed: boolean;
  /** One entry per CV field, in the order of CV_LEAF_FIELDS. */
  fields: FieldReport[];
  /** The photo spot: none when the template has no photo, ok when it works. */
  photo: PhotoStatus;
  /** One instruction per failure, each naming what to change. */
  missing: string[];
  /** Set when the template does not compile; nothing else is checked then. */
  renderError?: string;
  /** Page width beyond 794 px; 0 when it fits. */
  overflowPx: number;
  scripts: number;
  /** An empty CV compiles without throwing. */
  emptyCvRenders: boolean;
  deleteTargets: { total: number; invalid: string[] };
}

interface PageFindings {
  instances: Record<string, Observation[]>;
  inLink: string[];
  scripts: number;
  docWidth: number;
  deletePaths: (string | null)[];
  photo: PhotoStatus;
}

const errorLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0];

/**
 * Proves, by rendering the result in Chrome, that a template shows every CV
 * field and that each one can be edited, however its HTML is written. Every
 * field holds a unique value; the check finds that value in the page text
 * and asks whether it can be seen and where editing it would write.
 */
@Injectable()
export class TemplateCheckService {
  private readonly logger = new Logger(TemplateCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly browserPool: BrowserPoolService,
    private readonly composition: TemplateCompositionService,
    private readonly handlebars: HandlebarsService,
    private readonly style: StyleGenerationService,
  ) {}

  /**
   * Runs the check and keeps the report on the row. Never throws: a check that
   * cannot run is logged and the old result stays.
   */
  async checkAndStore(templateId: string): Promise<void> {
    try {
      await this.storeReport(templateId, await this.checkTemplate(templateId));
    } catch (error) {
      this.logger.warn(
        `Could not check template ${templateId}: ${errorLine(error)}`,
      );
    }
  }

  /** Raw SQL, so updated_at (the version of the template's content) does not move. */
  async storeReport(
    templateId: string,
    report: TemplateCheckReport,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "user_content"."templates"
      SET "check_report" = ${JSON.stringify(report)}::jsonb, "checked_at" = now()
      WHERE "id" = ${templateId}`;
  }

  async checkTemplate(templateId: string): Promise<TemplateCheckReport> {
    const row = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: {
        layout_html: true,
        sections: true,
        global_css: true,
        section_css: true,
        style_variables: true,
      },
    });
    if (!row) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }
    return this.checkParts({
      layout_html: row.layout_html ?? '',
      sections: (row.sections as Record<string, string> | null) ?? {},
      global_css: row.global_css ?? '',
      section_css: (row.section_css as Record<string, string> | null) ?? {},
      style_variables: row.style_variables as unknown as StyleVariables,
    });
  }

  async checkParts(parts: TemplateParts): Promise<TemplateCheckReport> {
    const { data, expected } = buildCheckFixture();
    const report: TemplateCheckReport = {
      passed: false,
      fields: [],
      photo: 'none',
      missing: [],
      overflowPx: 0,
      scripts: 0,
      emptyCvRenders: true,
      deleteTargets: { total: 0, invalid: [] },
    };

    let source: string;
    let body: string;
    try {
      source = this.composition.composeFromParts(
        parts.layout_html,
        parts.sections,
      );
      body = this.handlebars.compile(source, data);
    } catch (error) {
      report.renderError = errorLine(error);
      report.missing.push(
        `The template does not compile: ${report.renderError}`,
      );
      return report;
    }

    try {
      this.handlebars.compile(source, buildEmptyCv());
    } catch (error) {
      report.emptyCvRenders = false;
      report.missing.push(
        `The template throws on a CV with no content: ${errorLine(error)}`,
      );
    }

    const findings = await this.inspect(parts, body, expected);

    report.scripts = findings.scripts;
    if (findings.scripts > 0) {
      report.missing.push(
        `The page contains ${findings.scripts} script tag(s), remove them`,
      );
    }
    report.overflowPx = Math.max(0, findings.docWidth - CHECK_PAGE_WIDTH);
    report.deleteTargets.total = findings.deletePaths.length;
    report.deleteTargets.invalid = findings.deletePaths
      .filter((path) => !isRealItemPath(path))
      .map((path) => path ?? '(no data-path)');

    // Every concrete value of a field, then the field is as good as its worst.
    const byField = new Map<string, ReturnType<typeof classifyValue>[]>();
    for (const [value, exp] of Object.entries(expected)) {
      const results = byField.get(exp.field) ?? [];
      results.push(
        classifyValue(
          exp.path,
          findings.instances[value] ?? [],
          findings.inLink.includes(value),
        ),
      );
      byField.set(exp.field, results);
    }
    for (const path of CV_LEAF_FIELDS) {
      const worst = worstOf(byField.get(path) ?? []);
      const field: FieldReport = { path, status: worst.status };
      if (worst.found) field.found = worst.found;
      report.fields.push(field);
      const message = failureMessage(field);
      if (message) report.missing.push(message);
    }

    report.photo = findings.photo;
    const photoMessage = photoFailureMessage(findings.photo);
    if (photoMessage) report.missing.push(photoMessage);

    if (report.deleteTargets.invalid.length > 0) {
      report.missing.push(
        deleteTargetMessage(
          report.deleteTargets.invalid,
          report.deleteTargets.total,
        ),
      );
    }

    report.passed =
      report.fields.every((f) => f.status === 'ok') &&
      (report.photo === 'none' || report.photo === 'ok') &&
      report.scripts === 0 &&
      report.emptyCvRenders &&
      report.deleteTargets.invalid.length === 0;
    return report;
  }

  /** Lays the page out in Chrome and reads where each unique value ended up. */
  private inspect(
    parts: TemplateParts,
    body: string,
    expected: Record<string, ExpectedValue>,
  ): Promise<PageFindings> {
    const css = this.style.generatePdfCSS(
      parts.style_variables,
      [parts.global_css ?? '', ...Object.values(parts.section_css ?? {})].join(
        '\n',
      ),
    );
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;width:${CHECK_PAGE_WIDTH}px}${css}</style></head><body>${body}</body></html>`;
    const known = Object.keys(expected);

    return this.browserPool.withPage(async (page) => {
      await page.setViewport({ width: CHECK_PAGE_WIDTH, height: 1123 });
      await page.setContent(html, { waitUntil: 'load' });
      // Runs inside the page: only what is passed in is available there.
      const read = async (
        valuePattern: string,
        values: string[],
        width: number,
        placeholder: string,
        photoPath: string,
      ) => {
        await document.fonts.ready;
        window.scrollTo({ top: 0, behavior: 'instant' });
        const wanted = new Set(values);
        const instances: Record<
          string,
          { visible: boolean; editablePath: string | null }[]
        > = {};
        const faded = (el: Element) => {
          let opacity = 1;
          for (let e: Element | null = el; e; e = e.parentElement) {
            opacity *= Number(getComputedStyle(e).opacity);
          }
          return opacity < 0.05;
        };
        // Transparent fill is hidden text, unless the gradient behind it is
        // clipped to the letters.
        const clear = (el: Element) => {
          const fill = getComputedStyle(el).webkitTextFillColor;
          if (!/^(transparent|rgba\(.*,\s*0\))$/.test(fill)) return false;
          for (let e: Element | null = el; e; e = e.parentElement) {
            if (getComputedStyle(e).webkitBackgroundClip === 'text') {
              return false;
            }
          }
          return true;
        };
        // Runs a test on the point at the middle of a rectangle. Scrolls only
        // the page: a scroll box that clips would scroll its content into
        // view, and the user cannot do that.
        const probe = (
          rect: DOMRect,
          test: (x: number, y: number) => boolean,
        ) => {
          const y = rect.top + rect.height / 2;
          window.scrollTo({
            top: y - window.innerHeight / 2,
            behavior: 'instant',
          });
          const result = test(
            (Math.max(rect.left, 0) + Math.min(rect.right, width)) / 2,
            y - window.scrollY,
          );
          window.scrollTo({ top: 0, behavior: 'instant' });
          return result;
        };
        // Whether a box paints over what is under it: opaque, or an image.
        // A transparent or translucent one leaves the text readable.
        const alpha = (color: string) =>
          Number(/[,/]\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1);
        const paints = (style: CSSStyleDeclaration, replaced: boolean) =>
          Number(style.opacity) > 0.95 &&
          (replaced ||
            style.backgroundImage !== 'none' ||
            alpha(style.backgroundColor) > 0.95);
        const covers = (e: Element, isAncestor: boolean) => {
          if (!isAncestor) {
            return paints(
              getComputedStyle(e),
              e instanceof SVGSVGElement ||
                ['img', 'canvas', 'video', 'picture'].includes(e.localName),
            );
          }
          // An ancestor above its own content is a pseudo-element on top
          return ['::before', '::after'].some((pseudo) => {
            const style = getComputedStyle(e, pseudo);
            return (
              style.content !== 'none' &&
              style.display !== 'none' &&
              paints(style, style.content.startsWith('url('))
            );
          });
        };
        // Whether an element can be seen at a point: it is in the list of
        // elements there, and nothing above it paints over it. Elements with
        // pointer-events: none are not in the list, so an opaque click-through
        // overlay is not seen. `box` is what is hit for an element without a
        // box of its own.
        const onTop = (x: number, y: number, el: Element, box: Element) => {
          const stack = document.elementsFromPoint(x, y);
          const own = stack.findIndex((e) => el.contains(e) || e === box);
          return (
            own >= 0 &&
            !stack.slice(0, own).some((e) => covers(e, e.contains(el)))
          );
        };
        const shows = (range: Range, el: Element) => {
          if (getComputedStyle(el).pointerEvents === 'none') return true;
          // display: contents has no box, so the box around it is what is hit
          let box: Element = el;
          while (
            box.parentElement &&
            getComputedStyle(box).display === 'contents'
          ) {
            box = box.parentElement;
          }
          return Array.from(range.getClientRects()).every(
            (r) =>
              r.width <= 0 ||
              r.height <= 0 ||
              probe(r, (x, y) => onTop(x, y, el, box)),
          );
        };
        const walker = document.createTreeWalker(
          document.body,
          NodeFilter.SHOW_TEXT,
        );
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          const el = node.parentElement;
          if (!el) continue;
          for (const m of node.data.matchAll(new RegExp(valuePattern, 'gi'))) {
            const value = m[0].toLowerCase();
            if (!wanted.has(value)) continue;
            const range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            const rect = range.getBoundingClientRect();
            const visible =
              rect.width > 0 &&
              rect.height > 0 &&
              getComputedStyle(el).visibility === 'visible' &&
              !faded(el) &&
              !clear(el) &&
              rect.right > 0 &&
              rect.left < width &&
              rect.bottom > 0 &&
              shows(range, el);
            const editable = el.closest('[data-editable]');
            (instances[value] ??= []).push({
              visible,
              editablePath: editable?.getAttribute('data-path') ?? null,
            });
          }
        }
        const inLink = new Set<string>();
        for (const a of Array.from(document.querySelectorAll('a[href]'))) {
          const m = new RegExp(valuePattern, 'i').exec(
            a.getAttribute('href') ?? '',
          );
          if (m) inLink.add(m[0].toLowerCase());
        }
        // The photo: every <img> showing the placeholder. Last, because
        // the covered test scrolls the page.
        const photos = Array.from(document.querySelectorAll('img')).filter(
          (img) => img.getAttribute('src') === placeholder,
        );
        let textHasImage = false;
        const texts = document.createTreeWalker(
          document.body,
          NodeFilter.SHOW_TEXT,
        );
        while (texts.nextNode()) {
          const text = texts.currentNode as Text;
          const tag = text.parentElement?.tagName;
          if (
            tag !== 'STYLE' &&
            tag !== 'SCRIPT' &&
            text.data.includes('data:image/')
          ) {
            textHasImage = true;
            break;
          }
        }
        const uses = document.body.outerHTML.split(placeholder).length - 1;
        let photo:
          'none' | 'ok' | 'hidden' | 'covered' | 'not_editable' | 'as_text' =
          'ok';
        if (photos.length === 0 && uses === 0 && !textHasImage) {
          photo = 'none';
        } else if (textHasImage || uses > photos.length) {
          photo = 'as_text';
        } else if (
          photos.some((img) => {
            const rect = img.getBoundingClientRect();
            return !(
              rect.width > 0 &&
              rect.height > 0 &&
              getComputedStyle(img).visibility === 'visible' &&
              !faded(img) &&
              rect.right > 0 &&
              rect.left < width &&
              rect.bottom > 0
            );
          })
        ) {
          photo = 'hidden';
        } else if (
          photos.some(
            (img) =>
              !img.hasAttribute('data-editable-image') ||
              img.getAttribute('data-path') !== photoPath,
          )
        ) {
          photo = 'not_editable';
        } else if (
          photos.some(
            (img) =>
              !probe(
                img.getBoundingClientRect(),
                (x, y) => document.elementFromPoint(x, y) === img,
              ),
          )
        ) {
          photo = 'covered';
        }
        return {
          instances,
          inLink: Array.from(inLink),
          photo,
          scripts: document.querySelectorAll('script').length,
          docWidth: document.documentElement.scrollWidth,
          deletePaths: Array.from(
            document.querySelectorAll('[data-deletable-item]'),
          ).map((e) => e.getAttribute('data-path')),
        };
      };
      const args = [
        VALUE_PATTERN,
        known,
        CHECK_PAGE_WIDTH,
        PLACEHOLDER_PHOTO,
        CV_PHOTO_FIELD,
      ] as const;
      const screen = await page.evaluate(read, ...args);
      // The PDF is printed: a rule that hides a field only in print counts
      await page.emulateMediaType('print');
      const print = await page.evaluate(read, ...args);
      for (const [value, list] of Object.entries(screen.instances)) {
        list.forEach((seen, i) => {
          seen.visible = seen.visible && print.instances[value][i].visible;
        });
      }
      if (screen.photo === 'ok') screen.photo = print.photo;
      return screen;
    });
  }
}
