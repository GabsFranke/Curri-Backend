import type { Template } from '@prisma/client';
import type {
  BackendProtocolV2,
  EditResult,
  FileInfo,
  GlobResult,
  GrepMatch,
  GrepResult,
  LsResult,
  ReadRawResult,
  ReadResult,
  WriteResult,
} from 'deepagents';
import { PrismaService } from '../../../database/prisma.service';
import { TemplateCheckService } from '../../../cv/template-check.service';
import { formatCheckReport } from '../../../cv/template-check.util';
import { TemplatePreviewService } from '../../../cv/template-preview.service';
import { TemplateWriteService } from '../../../cv/template-write.service';
import { LoggerService } from '../../../logger/logger.service';
import { CV_SECTION_KEYS } from '../../../cv/cv-fields';
import {
  parseStoredPersona,
  toPersonaFile,
} from '../../../cv/sample-cv/template-persona';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { UiActionDto } from '../../dto/ui-action.dto';
import { createUiAction } from '../../dto/ui-action.factory';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import {
  grepText,
  matchesGlob,
  paginateText,
  toSegments,
} from './virtual-fs.util';

/** The 11 section keys of a template. */
const SECTION_KEYS = CV_SECTION_KEYS;

const MAX_TEMPLATES = 200;
const ROUTE = 'templates';

const ROW_SELECT = {
  id: true,
  auth0_user_id: true,
  is_public: true,
  layout_html: true,
  sections: true,
  global_css: true,
  section_css: true,
  style_variables: true,
  scene_js: true,
  sample_persona: true,
  updated_at: true,
} as const;

type TemplateRow = Pick<Template, keyof typeof ROW_SELECT>;

export interface TemplateBackendDeps {
  prisma: PrismaService;
  writer: TemplateWriteService;
  previewService: TemplatePreviewService;
  check: TemplateCheckService;
  queue: CvOperationQueueService;
  logger: LoggerService;
}

export interface TemplateBackendOptions {
  userId: string;
  emitUiAction?: (action: UiActionDto) => void;
}

/** A file of a template, `rel` being its path inside the template folder. */
interface TemplateFile {
  rel: string;
  /** null for the files that are rendered on read, see `rendered` */
  content: string | null;
  mimeType: string;
  readOnly?: boolean;
  /** What a file with null content is rendered into: a PNG, or the check report as text */
  rendered?: 'preview' | 'check';
  /** 0-based page of a preview file */
  page?: number;
}

interface Located {
  /** '/templates' when the caller used the full path, else '' */
  prefix: string;
  id: string | null;
  rel: string;
}

type WriteOutcome = { error?: string; metadata?: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** preview.png is page 1, preview-2.png and on are the later pages. */
function previewFile(page: number): TemplateFile {
  return {
    rel: page === 0 ? 'preview.png' : `preview-${page + 1}.png`,
    content: null,
    mimeType: 'image/png',
    readOnly: true,
    rendered: 'preview',
    page,
  };
}

const CHECK_FILE: TemplateFile = {
  rel: 'check.md',
  content: null,
  mimeType: 'text/markdown',
  readOnly: true,
  rendered: 'check',
};

const PREVIEW_FILE = /^preview(?:-([2-9]|[1-9]\d+))?\.png$/;

/** Exact string replacement with deepagents' semantics (its helper is internal). */
function replaceExact(
  content: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
): { content: string; occurrences: number } | { error: string } {
  if (content === '' && oldString === '') {
    return { content: newString, occurrences: 0 };
  }
  if (oldString === '') {
    return { error: 'Error: oldString cannot be empty when file has content' };
  }
  const occurrences = content.split(oldString).length - 1;
  if (occurrences === 0) {
    return { error: `Error: String not found in file: '${oldString}'` };
  }
  if (occurrences > 1 && !replaceAll) {
    return {
      error: `Error: String '${oldString}' has multiple occurrences (appears ${occurrences} times) in file. Use replace_all=True to replace all instances, or provide a more specific string with surrounding context.`,
    };
  }
  return { content: content.split(oldString).join(newString), occurrences };
}

/**
 * The user's templates as files, mapped onto the Template row:
 * `<id>/layout.hbs`, `<id>/sections/<key>.hbs|.css`, `<id>/styles.css`,
 * `<id>/variables.json`, `<id>/scene.js` (the three.js scene, listed only when
 * the template has one; writing it creates one), `<id>/persona.json` (the
 * sample persona its previews show, listed only when the template has one; a
 * built-in persona's id or a written CV that borrows a portrait, `{}` clears
 * it) and the read-only `<id>/preview.png`, plus
 * `preview-2.png` and on when the sample CV fills more pages, and the read-only
 * `<id>/check.md`, the result of the template check.
 *
 * Paths come from a CompositeBackend route with the `/templates/` prefix
 * already stripped; a full `/templates/...` path is accepted too and echoed
 * back in results. Methods return `error` and never throw.
 */
export class TemplateBackend implements BackendProtocolV2 {
  /**
   * The rendered pages per template, kept for one version of its row. The
   * promise is stored so concurrent calls share a single render.
   */
  private readonly previews = new Map<
    string,
    { version: number; pages: Promise<Uint8Array[]> }
  >();

  constructor(
    private readonly deps: TemplateBackendDeps,
    private readonly opts: TemplateBackendOptions,
  ) {}

  async ls(path: string): Promise<LsResult> {
    try {
      const at = this.locate(path);
      if (typeof at === 'string') return { error: at };

      if (!at.id) {
        const rows = await this.visibleFolders();
        return {
          files: rows.map((row) => ({
            path: `${at.prefix}/${row.id}/`,
            is_dir: true,
            size: 0,
            modified_at: row.updated_at.toISOString(),
          })),
        };
      }

      const row = await this.loadRow(at.id);
      if (!row) return { error: `Template '${at.id}' not found` };
      const files = this.filesOf(row);
      const base = `${at.prefix}/${row.id}`;
      const modified = row.updated_at.toISOString();

      if (at.rel === '') {
        files.push(...(await this.laterPreviews(row)));
        const entries: FileInfo[] = files
          .filter((f) => !f.rel.includes('/'))
          .map((f) => this.info(`${base}/${f.rel}`, f, modified));
        if (files.some((f) => f.rel.startsWith('sections/'))) {
          entries.push({
            path: `${base}/sections/`,
            is_dir: true,
            size: 0,
            modified_at: modified,
          });
        }
        return { files: entries };
      }
      if (at.rel === 'sections') {
        return {
          files: files
            .filter((f) => f.rel.startsWith('sections/'))
            .map((f) => this.info(`${base}/${f.rel}`, f, modified)),
        };
      }
      return { error: `'${path}' is not a directory` };
    } catch (error) {
      return this.fail(error);
    }
  }

  async read(filePath: string, offset = 0, limit = 500): Promise<ReadResult> {
    return this.readsRendered(filePath)
      ? this.serialized(filePath, () => this.readNow(filePath, offset, limit))
      : this.readNow(filePath, offset, limit);
  }

  private async readNow(
    filePath: string,
    offset: number,
    limit: number,
  ): Promise<ReadResult> {
    const found = await this.find(filePath);
    if ('error' in found) return { error: found.error };
    const { file, row } = found;
    if (file.rendered === 'check') {
      const report = await this.renderCheck(row);
      return 'error' in report
        ? { error: report.error }
        : paginateText(report.text, file.mimeType, offset, limit);
    }
    if (file.content === null) {
      const png = await this.renderPreview(row, file.page ?? 0);
      return 'error' in png ? { error: png.error } : png;
    }
    return paginateText(file.content, file.mimeType, offset, limit);
  }

  async readRaw(filePath: string): Promise<ReadRawResult> {
    return this.readsRendered(filePath)
      ? this.serialized(filePath, () => this.readRawNow(filePath))
      : this.readRawNow(filePath);
  }

  private async readRawNow(filePath: string): Promise<ReadRawResult> {
    const found = await this.find(filePath);
    if ('error' in found) return { error: found.error };
    const { file, row } = found;
    const now = row.updated_at.toISOString();
    if (file.rendered === 'check') {
      const report = await this.renderCheck(row);
      if ('error' in report) return { error: report.error };
      return {
        data: {
          content: report.text,
          mimeType: file.mimeType,
          created_at: now,
          modified_at: now,
        },
      };
    }
    if (file.content === null) {
      const png = await this.renderPreview(row, file.page ?? 0);
      if ('error' in png) return { error: png.error };
      return {
        data: {
          content: png.content,
          mimeType: png.mimeType,
          created_at: now,
          modified_at: now,
        },
      };
    }
    return {
      data: {
        content: file.content,
        mimeType: file.mimeType,
        created_at: now,
        modified_at: now,
      },
    };
  }

  async write(filePath: string, content: string): Promise<WriteResult> {
    return this.serialized(filePath, () => this.writeNow(filePath, content));
  }

  async edit(
    filePath: string,
    oldString: string,
    newString: string,
    replaceAll = false,
  ): Promise<EditResult> {
    return this.serialized(filePath, () =>
      this.editNow(filePath, oldString, newString, replaceAll),
    );
  }

  /**
   * Deep Agents runs the tool calls of one step in parallel, and the write service
   * reads and rewrites a whole JSON column, so concurrent writes to one
   * template would overwrite each other. Mutations queue per template id, and
   * so do the reads that render the template (preview and check), which would
   * otherwise report on content a write in the same step is replacing.
   */
  private readsRendered(filePath: string): boolean {
    const at = this.locate(filePath);
    return (
      typeof at !== 'string' &&
      (at.rel === CHECK_FILE.rel || PREVIEW_FILE.test(at.rel))
    );
  }

  private serialized<T>(filePath: string, run: () => Promise<T>): Promise<T> {
    const at = this.locate(filePath);
    if (typeof at === 'string' || !at.id) return run();
    return this.deps.queue.queueOperation(`template:${at.id}`, at.rel, run);
  }

  private async writeNow(
    filePath: string,
    content: string,
  ): Promise<WriteResult> {
    try {
      const target = await this.writable(filePath);
      if ('error' in target) return { error: target.error };
      const outcome = await this.apply(target.row, target.rel, content);
      if (outcome.error) return { error: outcome.error };
      return {
        path: filePath,
        filesUpdate: null,
        metadata: outcome.metadata,
      };
    } catch (error) {
      return this.fail(error);
    }
  }

  private async editNow(
    filePath: string,
    oldString: string,
    newString: string,
    replaceAll: boolean,
  ): Promise<EditResult> {
    try {
      const target = await this.writable(filePath);
      if ('error' in target) return { error: target.error };
      const current = this.filesOf(target.row).find(
        (f) => f.rel === target.rel,
      );
      if (!current || current.content === null) {
        return { error: `Error: File '${filePath}' not found` };
      }
      const replaced = replaceExact(
        current.content,
        oldString,
        newString,
        replaceAll,
      );
      if ('error' in replaced) return { error: replaced.error };
      const outcome = await this.apply(
        target.row,
        target.rel,
        replaced.content,
      );
      if (outcome.error) return { error: outcome.error };
      return {
        path: filePath,
        filesUpdate: null,
        occurrences: replaced.occurrences,
        metadata: outcome.metadata,
      };
    } catch (error) {
      return this.fail(error);
    }
  }

  async glob(pattern: string, path = '/'): Promise<GlobResult> {
    try {
      // Rendering the pages is slow, so only a pattern that can match a later
      // page file asks for them.
      const scanned = await this.scan(path, (relative) =>
        [2, 3, 4, 5, 6, 7, 8, 9].some((n) =>
          matchesGlob(
            relative.replace(/preview\.png$/, `preview-${n}.png`),
            pattern,
          ),
        ),
      );
      if ('error' in scanned) return { error: scanned.error };
      const files: FileInfo[] = scanned.entries
        .filter((e) => matchesGlob(e.relative, pattern))
        .map((e) => this.info(e.path, e.file, e.modified));
      return { files };
    } catch (error) {
      return this.fail(error);
    }
  }

  async grep(
    pattern: string,
    path?: string | null,
    glob?: string | null,
    maxCount?: number | null,
  ): Promise<GrepResult> {
    try {
      if (pattern === '') return { error: 'Error: pattern cannot be empty' };
      const scanned = await this.scan(path ?? '/');
      if ('error' in scanned) return { error: scanned.error };
      const matches: GrepMatch[] = [];
      for (const e of scanned.entries) {
        if (e.file.content === null) continue;
        if (glob && !matchesGlob(e.relative, glob)) continue;
        matches.push(...grepText(e.path, e.file.content, pattern));
      }
      if (maxCount != null && matches.length > maxCount) {
        return { matches: matches.slice(0, maxCount), truncated: true };
      }
      return { matches };
    } catch (error) {
      return this.fail(error);
    }
  }

  // ---- paths and rows ----

  private locate(path: string): Located | string {
    const segments = toSegments(path);
    if (!segments) return `Invalid path '${path}'`;
    const prefixed = segments[0] === ROUTE;
    const rest = prefixed ? segments.slice(1) : segments;
    return {
      prefix: prefixed ? `/${ROUTE}` : '',
      id: rest[0] ?? null,
      rel: rest.slice(1).join('/'),
    };
  }

  /**
   * The templates `ls` lists: the caller's own first, then the others, each
   * newest edit first, {@link MAX_TEMPLATES} in all, so an own template is
   * never dropped for public ones.
   */
  private async visibleFolders(): Promise<{ id: string; updated_at: Date }[]> {
    const select = { id: true, updated_at: true } as const;
    const orderBy = { updated_at: 'desc' } as const;
    const own = await this.deps.prisma.template.findMany({
      where: { auth0_user_id: this.opts.userId },
      select,
      orderBy,
      take: MAX_TEMPLATES,
    });
    if (own.length >= MAX_TEMPLATES) {
      return own;
    }
    const others = await this.deps.prisma.template.findMany({
      where: {
        AND: [
          this.visibleWhere(),
          {
            OR: [
              { auth0_user_id: null },
              { auth0_user_id: { not: this.opts.userId } },
            ],
          },
        ],
      },
      select,
      orderBy,
      take: MAX_TEMPLATES - own.length,
    });
    return [...own, ...others];
  }

  /** The rows of the templates `ls` lists, in its order (the caller's own first). */
  private async rowsOfVisibleFolders(): Promise<TemplateRow[]> {
    const ids = [
      ...new Set((await this.visibleFolders()).map((folder) => folder.id)),
    ];
    const rows = await this.deps.prisma.template.findMany({
      where: { id: { in: ids } },
      select: ROW_SELECT,
    });
    return ids
      .map((id) => rows.find((row) => row.id === id))
      .filter((row): row is TemplateRow => row !== undefined);
  }

  private visibleWhere() {
    return {
      OR: [
        { auth0_user_id: this.opts.userId },
        { is_public: true },
        { auth0_user_id: null },
      ],
    };
  }

  private loadRow(id: string): Promise<TemplateRow | null> {
    return this.deps.prisma.template.findFirst({
      where: { id, ...this.visibleWhere() },
      select: ROW_SELECT,
    });
  }

  private filesOf(row: TemplateRow): TemplateFile[] {
    const sections = isRecord(row.sections) ? row.sections : {};
    const sectionCss = isRecord(row.section_css) ? row.section_css : {};
    const files: TemplateFile[] = [
      { rel: 'layout.hbs', content: row.layout_html, mimeType: 'text/plain' },
      { rel: 'styles.css', content: row.global_css, mimeType: 'text/css' },
      {
        rel: 'variables.json',
        content: JSON.stringify(row.style_variables ?? {}, null, 2),
        mimeType: 'application/json',
      },
      previewFile(0),
      CHECK_FILE,
    ];
    if (typeof row.scene_js === 'string') {
      files.push({
        rel: 'scene.js',
        content: row.scene_js,
        mimeType: 'text/javascript',
      });
    }
    const persona = parseStoredPersona(row.sample_persona);
    if (persona) {
      files.push({
        rel: 'persona.json',
        content: JSON.stringify(toPersonaFile(persona), null, 2),
        mimeType: 'application/json',
      });
    }
    for (const key of SECTION_KEYS) {
      const html = sections[key];
      if (typeof html === 'string') {
        files.push({
          rel: `sections/${key}.hbs`,
          content: html,
          mimeType: 'text/plain',
        });
      }
    }
    for (const key of SECTION_KEYS) {
      const css = sectionCss[key];
      if (typeof css === 'string') {
        files.push({
          rel: `sections/${key}.css`,
          content: css,
          mimeType: 'text/css',
        });
      }
    }
    return files;
  }

  private info(path: string, file: TemplateFile, modified: string): FileInfo {
    return {
      path,
      is_dir: false,
      size: file.content === null ? 0 : file.content.length,
      modified_at: modified,
    };
  }

  private async find(
    filePath: string,
  ): Promise<{ row: TemplateRow; file: TemplateFile } | { error: string }> {
    try {
      const at = this.locate(filePath);
      if (typeof at === 'string') return { error: at };
      if (!at.id || at.rel === '') {
        return { error: `Error: File '${filePath}' not found` };
      }
      const row = await this.loadRow(at.id);
      if (!row) return { error: `Error: Template '${at.id}' not found` };
      const file =
        this.filesOf(row).find((f) => f.rel === at.rel) ??
        this.laterPreviewFile(at.rel);
      if (!file) return { error: `Error: File '${filePath}' not found` };
      return { row, file };
    } catch (error) {
      return this.fail(error);
    }
  }

  /**
   * Every file under `path`, with its path relative to `path`. For one
   * template, the later preview pages are listed (rendering them) when
   * `wantsPages` says yes to the preview.png entry's relative path.
   */
  private async scan(
    path: string,
    wantsPages?: (previewRelative: string) => boolean,
  ): Promise<
    | {
        entries: {
          path: string;
          relative: string;
          file: TemplateFile;
          modified: string;
        }[];
      }
    | { error: string }
  > {
    const at = this.locate(path);
    if (typeof at === 'string') return { error: at };
    const rows = at.id
      ? [await this.loadRow(at.id)].filter((r): r is TemplateRow => r !== null)
      : await this.rowsOfVisibleFolders();
    if (at.id && rows.length === 0) {
      return { error: `Template '${at.id}' not found` };
    }
    const entries = [];
    for (const row of rows) {
      const modified = row.updated_at.toISOString();
      const base = [at.id, at.rel].filter(Boolean).join('/');
      const relativeOf = (inside: string) =>
        base ? inside.slice(base.length + 1) : inside;
      const files = this.filesOf(row);
      const preview = `${row.id}/preview.png`;
      const previewShown = !base || preview.startsWith(`${base}/`);
      if (at.id && previewShown && wantsPages?.(relativeOf(preview))) {
        files.push(...(await this.laterPreviews(row)));
      }
      for (const file of files) {
        const inside = `${row.id}/${file.rel}`;
        if (base && !inside.startsWith(`${base}/`)) continue;
        entries.push({
          path: `${at.prefix}/${inside}`,
          relative: relativeOf(inside),
          file,
          modified,
        });
      }
    }
    return { entries };
  }

  // ---- writes ----

  /** The row and file path of a write, or why the write is not allowed. */
  private async writable(
    filePath: string,
  ): Promise<{ row: TemplateRow; rel: string } | { error: string }> {
    const at = this.locate(filePath);
    if (typeof at === 'string') return { error: at };
    if (!at.id || at.rel === '') {
      return { error: `Error: File '${filePath}' not found` };
    }
    const row = await this.loadRow(at.id);
    if (!row) return { error: `Error: Template '${at.id}' not found` };
    if (row.auth0_user_id !== this.opts.userId || row.is_public) {
      return {
        error: `Template '${at.id}' is read-only: it is public or belongs to another user. To adapt it, create a new template with create_template, read its files and write adapted copies into the new one.`,
      };
    }
    if (PREVIEW_FILE.test(at.rel)) {
      return {
        error: `${at.rel} is read-only; the preview files are rendered from the template`,
      };
    }
    if (at.rel === CHECK_FILE.rel) {
      return {
        error: `${at.rel} is read-only; it is the result of checking the template. Change the template files and read it again`,
      };
    }
    return { row, rel: at.rel };
  }

  /** Write one file through the write service, which validates and stores it. */
  private async apply(
    row: TemplateRow,
    rel: string,
    content: string,
  ): Promise<WriteOutcome> {
    try {
      const { warnings } = await this.deps.writer.writeFile(
        row.id,
        this.opts.userId,
        rel,
        content,
      );
      this.afterWrite(row.id);
      return warnings.length > 0 ? { metadata: { warnings } } : {};
    } catch (error) {
      return { error: getErrorMessage(error) };
    }
  }

  private afterWrite(id: string): void {
    try {
      this.opts.emitUiAction?.(
        createUiAction('TEMPLATE_UPDATED', { templateId: id }),
      );
    } catch (error) {
      this.deps.logger.warn(
        `Could not emit TEMPLATE_UPDATED for ${id}: ${getErrorMessage(error)}`,
      );
    }
  }

  // ---- preview and errors ----

  /** The pages of the current version of the row, rendered at most once. */
  private previewPages(row: TemplateRow): Promise<Uint8Array[]> {
    const version = row.updated_at.getTime();
    const cached = this.previews.get(row.id);
    if (cached?.version === version) return cached.pages;
    const entry = {
      version,
      pages: this.deps.previewService.generateTemplatePreviewById(row.id),
    };
    this.previews.set(row.id, entry);
    // A failed render is not kept, so the next call tries again.
    entry.pages.catch(() => {
      if (this.previews.get(row.id) === entry) this.previews.delete(row.id);
    });
    return entry.pages;
  }

  /** preview-2.png and on, one per page after the first; none if the render fails. */
  private async laterPreviews(row: TemplateRow): Promise<TemplateFile[]> {
    try {
      const pages = await this.previewPages(row);
      return pages.slice(1).map((_, i) => previewFile(i + 1));
    } catch {
      return [];
    }
  }

  /** A preview-<n>.png file, whether or not that page exists. */
  private laterPreviewFile(rel: string): TemplateFile | undefined {
    const n = PREVIEW_FILE.exec(rel)?.[1];
    return n ? previewFile(Number(n) - 1) : undefined;
  }

  private async renderPreview(
    row: TemplateRow,
    page: number,
  ): Promise<{ content: Uint8Array; mimeType: string } | { error: string }> {
    try {
      const pages = await this.previewPages(row);
      if (page >= pages.length) {
        const names = pages.map((_, i) => previewFile(i).rel);
        const list =
          names.length > 1
            ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
            : names[0];
        return {
          error: `The sample CV fills ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}: ${list}.`,
        };
      }
      return { content: pages[page], mimeType: 'image/png' };
    } catch (error) {
      return {
        error: `Could not render the preview: ${getErrorMessage(error)}`,
      };
    }
  }

  /** The check report of the row as text: Chrome renders the template on every read. */
  private async renderCheck(
    row: TemplateRow,
  ): Promise<{ text: string } | { error: string }> {
    try {
      const report = await this.deps.check.checkTemplate(row.id);
      return { text: formatCheckReport(report) };
    } catch (error) {
      return {
        error: `Could not check the template: ${getErrorMessage(error)}`,
      };
    }
  }

  private fail(error: unknown): { error: string } {
    const message = getErrorMessage(error);
    this.deps.logger.error(`Template backend failed: ${message}`);
    return { error: `Error: ${message}` };
  }
}
