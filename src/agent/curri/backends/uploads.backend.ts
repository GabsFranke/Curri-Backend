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
import { ChatRole } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import type { StorageService } from '../../../storage/storage.service.interface';
import { PdfProcessingService } from '../../../common/services/pdf-processing.service';
import { LoggerService } from '../../../logger/logger.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import {
  grepText,
  matchesGlob,
  paginateText,
  toSegments,
} from './virtual-fs.util';

const ROUTE = 'uploads';
const READ_ONLY = 'The uploads folder is read-only';

export interface UploadsBackendDeps {
  prisma: PrismaService;
  storage: StorageService;
  pdf: PdfProcessingService;
  logger: LoggerService;
}

export interface UploadsBackendOptions {
  userId: string;
  sessionId: string;
}

interface UploadFile {
  /** Folder name: the uuid in the storage key */
  folder: string;
  /** File name from the storage key */
  name: string;
  type: 'image' | 'pdf';
  mimeType: string;
  storageKey: string;
  size: number;
  modified: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * This chat's attachments as read-only files: `<uuid>/<filename>`, taken from
 * the storage key of the attachments the user sent. Images read as binary,
 * PDFs as their extracted text.
 *
 * Paths come from a CompositeBackend route with the `/uploads/` prefix
 * already stripped; a full `/uploads/...` path is accepted too and echoed
 * back in results. Methods return `error` and never throw.
 */
export class UploadsBackend implements BackendProtocolV2 {
  /** Extracted PDF text by storage key, so a PDF is parsed once per run. */
  private readonly pdfText = new Map<string, Promise<string>>();

  constructor(
    private readonly deps: UploadsBackendDeps,
    private readonly opts: UploadsBackendOptions,
  ) {}

  async ls(path: string): Promise<LsResult> {
    try {
      const at = this.locate(path);
      if ('error' in at) return { error: at.error };
      const uploads = await this.list();

      if (at.segments.length === 0) {
        const folders = new Map<string, string>();
        for (const u of uploads) folders.set(u.folder, u.modified);
        return {
          files: [...folders].map(([folder, modified]) => ({
            path: `${at.prefix}/${folder}/`,
            is_dir: true,
            size: 0,
            modified_at: modified,
          })),
        };
      }
      if (at.segments.length === 1) {
        const inside = uploads.filter((u) => u.folder === at.segments[0]);
        if (inside.length === 0) {
          return { error: `Directory '${path}' not found` };
        }
        return { files: inside.map((u) => this.info(at.prefix, u)) };
      }
      return { error: `'${path}' is not a directory` };
    } catch (error) {
      return this.fail(error);
    }
  }

  async read(filePath: string, offset = 0, limit = 500): Promise<ReadResult> {
    const content = await this.content(filePath);
    if ('error' in content) return { error: content.error };
    if (typeof content.value === 'string') {
      return paginateText(content.value, 'text/plain', offset, limit);
    }
    return { content: content.value, mimeType: content.mimeType };
  }

  async readRaw(filePath: string): Promise<ReadRawResult> {
    const content = await this.content(filePath);
    if ('error' in content) return { error: content.error };
    return {
      data: {
        content: content.value,
        mimeType:
          typeof content.value === 'string' ? 'text/plain' : content.mimeType,
        created_at: content.modified,
        modified_at: content.modified,
      },
    };
  }

  write(): WriteResult {
    return { error: READ_ONLY };
  }

  edit(): EditResult {
    return { error: READ_ONLY };
  }

  async glob(pattern: string, path = '/'): Promise<GlobResult> {
    try {
      const scanned = await this.scan(path);
      if ('error' in scanned) return { error: scanned.error };
      return {
        files: scanned.entries
          .filter((e) => matchesGlob(e.relative, pattern))
          .map((e) => this.info(scanned.prefix, e.upload)),
      };
    } catch (error) {
      return this.fail(error);
    }
  }

  /** PDFs are searched as text; images are skipped. */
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
      for (const { upload, relative } of scanned.entries) {
        if (upload.type !== 'pdf') continue;
        if (glob && !matchesGlob(relative, glob)) continue;
        try {
          const text = await this.extractText(upload);
          matches.push(
            ...grepText(
              `${scanned.prefix}/${upload.folder}/${upload.name}`,
              text,
              pattern,
            ),
          );
        } catch (error) {
          this.deps.logger.warn(
            `Could not search ${upload.name}: ${getErrorMessage(error)}`,
          );
        }
      }
      if (maxCount != null && matches.length > maxCount) {
        return { matches: matches.slice(0, maxCount), truncated: true };
      }
      return { matches };
    } catch (error) {
      return this.fail(error);
    }
  }

  // ---- attachments ----

  /** The attachments of the session's USER messages, oldest first. */
  private async list(): Promise<UploadFile[]> {
    const rows = await this.deps.prisma.chatHistory.findMany({
      where: {
        session_id: this.opts.sessionId,
        auth0_user_id: this.opts.userId,
        role: ChatRole.USER,
      },
      select: { metadata: true, timestamp: true },
      orderBy: { timestamp: 'asc' },
    });

    const uploads: UploadFile[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const meta = isRecord(row.metadata) ? row.metadata : {};
      const attachments = Array.isArray(meta.attachments)
        ? meta.attachments
        : meta.attachment
          ? [meta.attachment]
          : [];
      for (const attachment of attachments) {
        const upload = this.toUpload(attachment, row.timestamp.toISOString());
        if (!upload) continue;
        const key = `${upload.folder}/${upload.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        uploads.push(upload);
      }
    }
    return uploads;
  }

  private toUpload(attachment: unknown, modified: string): UploadFile | null {
    if (!isRecord(attachment)) return null;
    const { type, mimeType, storageKey, size } = attachment;
    if (type !== 'image' && type !== 'pdf') return null;
    if (typeof storageKey !== 'string') return null;
    const parts = storageKey.split('?')[0].split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return {
      folder: parts[parts.length - 2],
      name: parts[parts.length - 1],
      type,
      mimeType:
        typeof mimeType === 'string'
          ? mimeType
          : type === 'pdf'
            ? 'application/pdf'
            : 'image/png',
      storageKey,
      size: typeof size === 'number' ? size : 0,
      modified,
    };
  }

  private info(prefix: string, upload: UploadFile): FileInfo {
    return {
      path: `${prefix}/${upload.folder}/${upload.name}`,
      is_dir: false,
      size: upload.size,
      modified_at: upload.modified,
    };
  }

  private locate(path: string):
    | { prefix: string; segments: string[] }
    | {
        error: string;
      } {
    const segments = toSegments(path);
    if (!segments) return { error: `Invalid path '${path}'` };
    const prefixed = segments[0] === ROUTE;
    return {
      prefix: prefixed ? `/${ROUTE}` : '',
      segments: prefixed ? segments.slice(1) : segments,
    };
  }

  private async scan(path: string): Promise<
    | {
        prefix: string;
        entries: { upload: UploadFile; relative: string }[];
      }
    | { error: string }
  > {
    const at = this.locate(path);
    if ('error' in at) return at;
    const base = at.segments.join('/');
    const entries = (await this.list())
      .map((upload) => ({
        upload,
        relative: `${upload.folder}/${upload.name}`,
      }))
      .filter((e) => !base || e.relative.startsWith(`${base}/`))
      .map((e) => ({
        upload: e.upload,
        relative: base ? e.relative.slice(base.length + 1) : e.relative,
      }));
    return { prefix: at.prefix, entries };
  }

  // ---- content ----

  private async content(
    filePath: string,
  ): Promise<
    | { value: string | Uint8Array; mimeType: string; modified: string }
    | { error: string }
  > {
    try {
      const at = this.locate(filePath);
      if ('error' in at) return { error: at.error };
      const [folder, name] = at.segments;
      const upload =
        at.segments.length === 2
          ? (await this.list()).find(
              (u) => u.folder === folder && u.name === name,
            )
          : undefined;
      if (!upload) return { error: `File '${filePath}' not found` };

      if (upload.type === 'pdf') {
        return {
          value: await this.extractText(upload),
          mimeType: 'text/plain',
          modified: upload.modified,
        };
      }
      return {
        value: new Uint8Array(await this.download(upload)),
        mimeType: upload.mimeType,
        modified: upload.modified,
      };
    } catch (error) {
      return this.fail(error);
    }
  }

  private extractText(upload: UploadFile): Promise<string> {
    let text = this.pdfText.get(upload.storageKey);
    if (!text) {
      text = this.download(upload).then((bytes) =>
        this.deps.pdf.pdfToText(bytes),
      );
      this.pdfText.set(upload.storageKey, text);
      // A failed parse is not kept, so a later read tries again.
      text.catch(() => this.pdfText.delete(upload.storageKey));
    }
    return text;
  }

  private async download(upload: UploadFile): Promise<Buffer> {
    const url = await this.deps.storage.getDownloadUrl(upload.storageKey);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Could not download ${upload.name} (HTTP ${response.status})`,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private fail(error: unknown): { error: string } {
    const message = getErrorMessage(error);
    this.deps.logger.error(`Uploads backend failed: ${message}`);
    return { error: `Error: ${message}` };
  }
}
