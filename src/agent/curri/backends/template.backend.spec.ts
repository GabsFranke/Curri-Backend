import { BadRequestException } from '@nestjs/common';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { TemplateBackend } from './template.backend';

const USER = 'auth0|me';
const ID = 'tpl-1';

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    auth0_user_id: USER,
    is_public: false,
    layout_html: '<div>{{#> section "summary"}}{{/section}}</div>',
    sections: { summary: '<p>{{summary}}</p>' },
    global_css: 'body { color: var(--c); }',
    section_css: { summary: '.s { margin: 0; }' },
    style_variables: { typography: {}, colors: {}, layout: {} },
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function setup(row: Record<string, unknown> | null = makeRow()) {
  const deps = {
    prisma: {
      template: {
        findFirst: jest.fn().mockResolvedValue(row),
        findMany: jest.fn().mockResolvedValue(row ? [row] : []),
      },
    },
    layoutService: { setLayout: jest.fn().mockResolvedValue({}) },
    sectionService: {
      setSection: jest.fn().mockResolvedValue({
        success: true,
        errors: [],
        appliedFixes: ['wrapped orphan expression'],
        warnings: [],
      }),
    },
    cssService: {
      setGlobalCss: jest.fn().mockResolvedValue({ success: true }),
      setSectionCss: jest.fn().mockResolvedValue({ success: true }),
      setStyleVariables: jest.fn().mockResolvedValue({ success: true }),
    },
    previewService: {
      generateTemplatePreviewById: jest
        .fn()
        .mockResolvedValue([new Uint8Array([137, 80, 78, 71])]),
    },
    thumbnails: { scheduleTemplateThumbnailGeneration: jest.fn() },
    queue: new CvOperationQueueService(),
    logger: { warn: jest.fn(), error: jest.fn(), log: jest.fn() },
  };
  const emitUiAction = jest.fn();
  const backend = new TemplateBackend(deps as never, {
    userId: USER,
    emitUiAction,
  });
  return { backend, deps, emitUiAction };
}

describe('TemplateBackend', () => {
  describe('ls', () => {
    it('lists the visible templates as folders', async () => {
      const { backend, deps } = setup();
      const result = await backend.ls('/');

      expect(result.files).toEqual([
        expect.objectContaining({ path: `/${ID}/`, is_dir: true }),
      ]);
      const where = deps.prisma.template.findMany.mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { auth0_user_id: USER },
        { is_public: true },
        { auth0_user_id: null },
      ]);
    });

    it('echoes the /templates prefix when the caller used it', async () => {
      const { backend } = setup();
      const result = await backend.ls('/templates/');
      expect(result.files?.[0].path).toBe(`/templates/${ID}/`);
    });

    it('lists only the files and sections that exist', async () => {
      const { backend } = setup();
      const top = await backend.ls(`/${ID}/`);
      expect(top.files?.map((f) => f.path)).toEqual([
        `/${ID}/layout.hbs`,
        `/${ID}/styles.css`,
        `/${ID}/variables.json`,
        `/${ID}/preview.png`,
        `/${ID}/sections/`,
      ]);

      const sections = await backend.ls(`/${ID}/sections/`);
      expect(sections.files?.map((f) => f.path)).toEqual([
        `/${ID}/sections/summary.hbs`,
        `/${ID}/sections/summary.css`,
      ]);
    });

    it('returns an error for an unknown template', async () => {
      const { backend } = setup(null);
      const result = await backend.ls(`/${ID}/`);
      expect(result.error).toContain('not found');
    });
  });

  describe('read', () => {
    it.each([
      ['layout.hbs', 'layout_html'],
      ['styles.css', 'global_css'],
      ['sections/summary.hbs', 'sections'],
      ['sections/summary.css', 'section_css'],
    ])('reads %s from the right column', async (file, column) => {
      const row = makeRow();
      const { backend } = setup(row);
      const result = await backend.read(`/${ID}/${file}`);

      const value = (row as Record<string, unknown>)[column];
      const expected =
        typeof value === 'string'
          ? value
          : (value as { summary: string }).summary;
      expect(result.content).toBe(expected);
    });

    it('reads variables.json as pretty JSON', async () => {
      const { backend } = setup();
      const result = await backend.read(`/${ID}/variables.json`);
      expect(result.mimeType).toBe('application/json');
      expect(JSON.parse(result.content as string)).toEqual({
        typography: {},
        colors: {},
        layout: {},
      });
    });

    it('renders preview.png as PNG binary', async () => {
      const { backend, deps } = setup();
      const result = await backend.read(`/${ID}/preview.png`);

      expect(
        deps.previewService.generateTemplatePreviewById,
      ).toHaveBeenCalledWith(ID);
      expect(result.mimeType).toBe('image/png');
      expect(result.content).toBeInstanceOf(Uint8Array);
      expect(Array.from(result.content as Uint8Array)).toEqual([
        137, 80, 78, 71,
      ]);
    });

    it('returns an error when the preview fails', async () => {
      const { backend, deps } = setup();
      deps.previewService.generateTemplatePreviewById.mockRejectedValue(
        new Error('browser down'),
      );
      const result = await backend.read(`/${ID}/preview.png`);
      expect(result.error).toContain('browser down');
    });

    describe('preview pages', () => {
      const PAGE_1 = new Uint8Array([1, 1]);
      const PAGE_2 = new Uint8Array([2, 2]);

      function twoPages() {
        const ctx = setup();
        ctx.deps.previewService.generateTemplatePreviewById.mockResolvedValue([
          PAGE_1,
          PAGE_2,
        ]);
        return ctx;
      }

      it('lists one preview file per page', async () => {
        const { backend } = twoPages();
        const top = await backend.ls(`/${ID}/`);
        expect(top.files?.map((f) => f.path)).toEqual([
          `/${ID}/layout.hbs`,
          `/${ID}/styles.css`,
          `/${ID}/variables.json`,
          `/${ID}/preview.png`,
          `/${ID}/preview-2.png`,
          `/${ID}/sections/`,
        ]);
      });

      it('lists later pages in a glob that can match them, and renders only then', async () => {
        const { backend, deps } = twoPages();
        const result = await backend.glob('*.png', `/${ID}/`);
        expect(result.files?.map((f) => f.path)).toEqual([
          `/${ID}/preview.png`,
          `/${ID}/preview-2.png`,
        ]);

        deps.previewService.generateTemplatePreviewById.mockClear();
        await backend.glob('**/*.css', '/');
        await backend.glob('*.css', `/${ID}/`);
        expect(
          deps.previewService.generateTemplatePreviewById,
        ).not.toHaveBeenCalled();
      });

      it('renders once for an ls and two reads', async () => {
        const { backend, deps } = twoPages();
        await backend.ls(`/${ID}/`);
        const first = await backend.read(`/${ID}/preview.png`);
        const second = await backend.read(`/${ID}/preview-2.png`);

        expect(first.content).toBe(PAGE_1);
        expect(second.content).toBe(PAGE_2);
        expect(
          deps.previewService.generateTemplatePreviewById,
        ).toHaveBeenCalledTimes(1);
      });

      it('shares one render between concurrent calls', async () => {
        const { backend, deps } = twoPages();
        await Promise.all([
          backend.read(`/${ID}/preview.png`),
          backend.read(`/${ID}/preview-2.png`),
          backend.ls(`/${ID}/`),
        ]);
        expect(
          deps.previewService.generateTemplatePreviewById,
        ).toHaveBeenCalledTimes(1);
      });

      it('renders again after a write bumps updated_at', async () => {
        const { backend, deps } = twoPages();
        await backend.read(`/${ID}/preview.png`);

        deps.prisma.template.findFirst.mockResolvedValue(
          makeRow({ updated_at: new Date('2026-01-02T00:00:00Z') }),
        );
        await backend.write(`/${ID}/layout.hbs`, '<div>new</div>');
        await backend.read(`/${ID}/preview.png`);

        expect(
          deps.previewService.generateTemplatePreviewById,
        ).toHaveBeenCalledTimes(2);
      });

      it('names the files when the page is past the last one', async () => {
        const { backend } = twoPages();
        const result = await backend.read(`/${ID}/preview-3.png`);
        expect(result.error).toBe(
          'The sample CV fills 2 pages: preview.png and preview-2.png.',
        );
      });

      it('lists preview.png only when the render fails, and retries later', async () => {
        const { backend, deps } = setup();
        deps.previewService.generateTemplatePreviewById.mockRejectedValueOnce(
          new Error('browser down'),
        );
        const top = await backend.ls(`/${ID}/`);
        const paths = top.files?.map((f) => f.path);
        expect(paths).toContain(`/${ID}/preview.png`);
        expect(paths).not.toContain(`/${ID}/preview-2.png`);

        const read = await backend.read(`/${ID}/preview.png`);
        expect(read.error).toBeUndefined();
      });
    });

    it('reads a public template of another user', async () => {
      const { backend } = setup(
        makeRow({ auth0_user_id: 'auth0|other', is_public: true }),
      );
      const result = await backend.read(`/${ID}/layout.hbs`);
      expect(result.error).toBeUndefined();
      expect(result.content).toContain('section');
    });

    it('returns an error for a missing file and a traversal path', async () => {
      const { backend } = setup();
      expect(
        (await backend.read(`/${ID}/sections/skills.hbs`)).error,
      ).toContain('not found');
      expect((await backend.read(`/${ID}/../x`)).error).toContain(
        'Invalid path',
      );
    });
  });

  describe('write', () => {
    it('sets the layout and emits TEMPLATE_UPDATED, then schedules a thumbnail', async () => {
      const { backend, deps, emitUiAction } = setup();
      const result = await backend.write(`/${ID}/layout.hbs`, '<div>new</div>');

      expect(result.error).toBeUndefined();
      expect(deps.layoutService.setLayout).toHaveBeenCalledWith(
        ID,
        '<div>new</div>',
        USER,
      );
      expect(emitUiAction).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'TEMPLATE_UPDATED',
          payload: { templateId: ID },
        }),
      );
      expect(
        deps.thumbnails.scheduleTemplateThumbnailGeneration,
      ).toHaveBeenCalledWith(ID);
    });

    it('sets a section and reports the auto-fixes', async () => {
      const { backend, deps } = setup();
      const result = await backend.write(`/${ID}/sections/skills.hbs`, '<p/>');

      expect(deps.sectionService.setSection).toHaveBeenCalledWith(
        ID,
        'skills',
        '<p/>',
        USER,
      );
      expect(result.metadata).toEqual({
        appliedFixes: ['wrapped orphan expression'],
        warnings: [],
      });
    });

    it('sets section css and global css', async () => {
      const { backend, deps } = setup();
      await backend.write(`/${ID}/sections/summary.css`, '.a{}');
      await backend.write(`/${ID}/styles.css`, '.b{}');

      expect(deps.cssService.setSectionCss).toHaveBeenCalledWith(
        ID,
        'summary',
        '.a{}',
        USER,
      );
      expect(deps.cssService.setGlobalCss).toHaveBeenCalledWith(
        ID,
        '.b{}',
        USER,
      );
    });

    it('sets variables.json with the page defaults filled in', async () => {
      const { backend, deps } = setup();
      const content = JSON.stringify({
        typography: { size: 11 },
        colors: { text: '#000' },
        layout: { gap: '4mm' },
      });
      const result = await backend.write(`/${ID}/variables.json`, content);

      expect(result.error).toBeUndefined();
      const [id, variables, user] =
        deps.cssService.setStyleVariables.mock.calls[0];
      expect(id).toBe(ID);
      expect(user).toBe(USER);
      expect(variables.typography).toEqual({ size: 11 });
      expect(variables.layout.page).toEqual({
        margin_top: '15mm',
        margin_bottom: '15mm',
        margin_left: '15mm',
        margin_right: '15mm',
        allow_section_breaks: 'true',
        allow_item_breaks: 'false',
      });
    });

    it('returns an error for variables.json that is not JSON', async () => {
      const { backend, deps } = setup();
      const result = await backend.write(`/${ID}/variables.json`, '{nope');
      expect(result.error).toContain('valid JSON');
      expect(deps.cssService.setStyleVariables).not.toHaveBeenCalled();
    });

    it('returns the validator messages and writes nothing on a layout failure', async () => {
      const { backend, deps, emitUiAction } = setup();
      deps.layoutService.setLayout.mockRejectedValue(
        new BadRequestException(
          'Layout validation failed:\n\n1. Missing section',
        ),
      );
      const result = await backend.write(`/${ID}/layout.hbs`, '<div/>');

      expect(result.error).toContain('Missing section');
      expect(result.path).toBeUndefined();
      expect(emitUiAction).not.toHaveBeenCalled();
      expect(
        deps.thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });

    it('returns the validator messages on a section failure', async () => {
      const { backend, deps, emitUiAction } = setup();
      deps.sectionService.setSection.mockRejectedValue(
        new BadRequestException({
          message: 'Section validation failed',
          errors: ['no data-path'],
          appliedFixes: ['added data-deletable-item'],
          warnings: [],
        }),
      );
      const result = await backend.write(`/${ID}/sections/skills.hbs`, '<p/>');

      expect(result.error).toContain('1. no data-path');
      expect(result.error).toContain('added data-deletable-item');
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('returns the validator messages on a css failure', async () => {
      const { backend, deps, emitUiAction } = setup();
      deps.cssService.setGlobalCss.mockResolvedValue({
        success: false,
        errors: ['hardcoded color #fff'],
      });
      const result = await backend.write(`/${ID}/styles.css`, 'a{color:#fff}');

      expect(result.error).toContain('hardcoded color #fff');
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('refuses to write another user template', async () => {
      const { backend, deps, emitUiAction } = setup(
        makeRow({ auth0_user_id: 'auth0|other', is_public: false }),
      );
      const result = await backend.write(`/${ID}/layout.hbs`, '<div/>');

      expect(result.error).toContain('read-only');
      expect(deps.layoutService.setLayout).not.toHaveBeenCalled();
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('refuses to write a public template, even the owner one', async () => {
      const { backend, deps } = setup(makeRow({ is_public: true }));
      const result = await backend.write(`/${ID}/styles.css`, 'a{}');

      expect(result.error).toContain('read-only');
      expect(deps.cssService.setGlobalCss).not.toHaveBeenCalled();
    });

    it('refuses preview files and unknown files', async () => {
      const { backend } = setup();
      expect((await backend.write(`/${ID}/preview.png`, 'x')).error).toContain(
        'read-only',
      );
      expect(
        (await backend.write(`/${ID}/preview-2.png`, 'x')).error,
      ).toContain('read-only');
      expect((await backend.write(`/${ID}/notes.txt`, 'x')).error).toContain(
        'not a template file',
      );
      expect(
        (await backend.write(`/${ID}/sections/header.hbs`, 'x')).error,
      ).toContain('not a template file');
    });

    it('keeps all sections when parallel writes read and rewrite the same JSON', async () => {
      const { backend, deps } = setup();
      const keys = [
        'about_me',
        'experience',
        'education',
        'projects',
        'skills',
        'languages',
      ];
      let stored: Record<string, string> = {};
      // Like the real service: read the whole object, yield, write it all back.
      deps.sectionService.setSection.mockImplementation(
        async (_id: string, key: string, html: string) => {
          const snapshot = { ...stored };
          await new Promise((resolve) => setTimeout(resolve, 5));
          stored = { ...snapshot, [key]: html };
          return { success: true, errors: [], appliedFixes: [], warnings: [] };
        },
      );

      const results = await Promise.all(
        keys.map((key) =>
          backend.write(`/${ID}/sections/${key}.hbs`, `<p>${key}</p>`),
        ),
      );

      expect(results.every((r) => r.error === undefined)).toBe(true);
      expect(Object.keys(stored).sort()).toEqual([...keys].sort());
      for (const key of keys) expect(stored[key]).toBe(`<p>${key}</p>`);
    });

    it('returns a failed write error and lets the next write on the template run', async () => {
      const { backend, deps } = setup();
      deps.sectionService.setSection.mockRejectedValueOnce(
        new BadRequestException('bad section'),
      );

      const [failed, next] = await Promise.all([
        backend.write(`/${ID}/sections/skills.hbs`, '<p>1</p>'),
        backend.write(`/${ID}/sections/summary.hbs`, '<p>2</p>'),
      ]);
      const after = await backend.write(
        `/${ID}/sections/skills.hbs`,
        '<p>3</p>',
      );

      expect(failed.error).toContain('bad section');
      expect(next.error).toBeUndefined();
      expect(after.error).toBeUndefined();
      expect(deps.sectionService.setSection).toHaveBeenCalledTimes(3);
    });
  });

  describe('edit', () => {
    it('replaces text and writes the result through the validator', async () => {
      const { backend, deps } = setup();
      const result = await backend.edit(
        `/${ID}/styles.css`,
        'color: var(--c)',
        'color: var(--d)',
      );

      expect(result.error).toBeUndefined();
      expect(result.occurrences).toBe(1);
      expect(deps.cssService.setGlobalCss).toHaveBeenCalledWith(
        ID,
        'body { color: var(--d); }',
        USER,
      );
    });

    it('fails when the text is missing or ambiguous', async () => {
      const { backend, deps } = setup(
        makeRow({ global_css: 'a { x: 1; } b { x: 1; }' }),
      );
      const missing = await backend.edit(`/${ID}/styles.css`, 'zzz', 'y');
      const ambiguous = await backend.edit(`/${ID}/styles.css`, 'x: 1', 'x: 2');

      expect(missing.error).toContain('not found');
      expect(ambiguous.error).toContain('multiple occurrences');
      expect(deps.cssService.setGlobalCss).not.toHaveBeenCalled();

      const all = await backend.edit(`/${ID}/styles.css`, 'x: 1', 'x: 2', true);
      expect(all.occurrences).toBe(2);
    });

    it('returns an error for another user template', async () => {
      const { backend, deps } = setup(
        makeRow({ auth0_user_id: 'auth0|other' }),
      );
      const result = await backend.edit(`/${ID}/styles.css`, 'a', 'b');

      expect(result.error).toContain('read-only');
      expect(deps.cssService.setGlobalCss).not.toHaveBeenCalled();
    });
  });

  describe('glob and grep', () => {
    it('globs files relative to the search path', async () => {
      const { backend } = setup();
      const all = await backend.glob('**/*.css', '/');
      expect(all.files?.map((f) => f.path)).toEqual([
        `/${ID}/styles.css`,
        `/${ID}/sections/summary.css`,
      ]);

      const inTemplate = await backend.glob('sections/*.hbs', `/${ID}/`);
      expect(inTemplate.files?.map((f) => f.path)).toEqual([
        `/${ID}/sections/summary.hbs`,
      ]);
    });

    it('greps literal text and skips preview.png', async () => {
      const { backend } = setup();
      const result = await backend.grep('var(--c)', '/');
      expect(result.matches).toEqual([
        {
          path: `/${ID}/styles.css`,
          line: 1,
          text: 'body { color: var(--c); }',
        },
      ]);

      const filtered = await backend.grep('margin', '/', '*.hbs');
      expect(filtered.matches).toEqual([]);
    });
  });
});
