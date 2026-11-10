import { BadRequestException } from '@nestjs/common';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { SAMPLE_PERSONAS } from '../../../cv/sample-cv/sample-cv';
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
    scene_js: null,
    sample_persona: null,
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
    writer: {
      writeFile: jest.fn().mockResolvedValue({ warnings: [] }),
    },
    previewService: {
      generateTemplatePreviewById: jest
        .fn()
        .mockResolvedValue([new Uint8Array([137, 80, 78, 71])]),
    },
    check: {
      checkTemplate: jest.fn().mockResolvedValue({
        passed: true,
        photo: 'none',
        missing: [],
        overflowPx: 0,
      }),
    },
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
    /** A Prisma fake: the caller's own rows for the own query, the others for the rest. */
    const rowsFor = (
      deps: ReturnType<typeof setup>['deps'],
      own: Array<Record<string, unknown>>,
      others: Array<Record<string, unknown>>,
    ) => {
      deps.prisma.template.findMany.mockImplementation(
        ({
          where,
          take,
        }: {
          where: { auth0_user_id?: string };
          take: number;
        }) =>
          Promise.resolve(
            (where.auth0_user_id === USER ? own : others).slice(0, take),
          ),
      );
    };

    it('lists the visible templates as folders', async () => {
      const { backend, deps } = setup();
      rowsFor(deps, [], [makeRow()]);
      const result = await backend.ls('/');

      expect(result.files).toEqual([
        expect.objectContaining({ path: `/${ID}/`, is_dir: true }),
      ]);
      const where = deps.prisma.template.findMany.mock.calls[1][0].where;
      expect(where.AND[0].OR).toEqual([
        { auth0_user_id: USER },
        { is_public: true },
        { auth0_user_id: null },
      ]);
    });

    it('lists the own templates before the public ones, however recent those are', async () => {
      const { backend, deps } = setup();
      rowsFor(
        deps,
        [makeRow({ id: 'own-old', updated_at: new Date('2020-01-01') })],
        [makeRow({ id: 'public-new', updated_at: new Date('2026-06-01') })],
      );

      const result = await backend.ls('/');

      expect(result.files?.map((f) => f.path)).toEqual([
        '/own-old/',
        '/public-new/',
      ]);
    });

    it('stops at 200 with the own templates first, and reads no more public ones than fit', async () => {
      const { backend, deps } = setup();
      const many = (prefix: string, n: number) =>
        Array.from({ length: n }, (_, i) => makeRow({ id: `${prefix}-${i}` }));
      rowsFor(deps, many('own', 50), many('pub', 500));

      const result = await backend.ls('/');

      expect(result.files).toHaveLength(200);
      expect(result.files?.[49].path).toBe('/own-49/');
      expect(result.files?.[50].path).toBe('/pub-0/');
      expect(deps.prisma.template.findMany.mock.calls[1][0].take).toBe(150);
    });

    it('skips the second read when the own templates fill the list', async () => {
      const { backend, deps } = setup();
      rowsFor(
        deps,
        Array.from({ length: 250 }, (_, i) => makeRow({ id: `own-${i}` })),
        [makeRow()],
      );

      const result = await backend.ls('/');

      expect(result.files).toHaveLength(200);
      expect(deps.prisma.template.findMany).toHaveBeenCalledTimes(1);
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
        `/${ID}/check.md`,
        `/${ID}/sections/`,
      ]);

      const sections = await backend.ls(`/${ID}/sections/`);
      expect(sections.files?.map((f) => f.path)).toEqual([
        `/${ID}/sections/summary.hbs`,
        `/${ID}/sections/summary.css`,
      ]);
    });

    it('lists scene.js only when the template has a scene', async () => {
      const without = await setup().backend.ls(`/${ID}/`);
      const withScene = await setup(
        makeRow({ scene_js: 'export default {}' }),
      ).backend.ls(`/${ID}/`);

      expect(without.files?.map((f) => f.path)).not.toContain(
        `/${ID}/scene.js`,
      );
      expect(withScene.files?.map((f) => f.path)).toContain(`/${ID}/scene.js`);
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

    it('reads scene.js as JavaScript', async () => {
      const { backend } = setup(makeRow({ scene_js: 'export default {}' }));
      const result = await backend.read(`/${ID}/scene.js`);
      expect(result.mimeType).toBe('text/javascript');
      expect(result.content).toBe('export default {}');
    });

    it('does not find scene.js on a template without a scene', async () => {
      const { backend } = setup();
      const result = await backend.read(`/${ID}/scene.js`);
      expect(result.error).toContain('not found');
    });

    it('reads the scene.js of a public template of another user', async () => {
      const { backend } = setup(
        makeRow({
          auth0_user_id: null,
          is_public: true,
          scene_js: 'export default {}',
        }),
      );
      const result = await backend.read(`/${ID}/scene.js`);
      expect(result.content).toBe('export default {}');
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

    describe('check.md', () => {
      const failed = {
        passed: false,
        photo: 'covered',
        missing: ['awards.*.name is not on the page. Print it', 'Second thing'],
        overflowPx: 40,
      };

      it('is rendered from a check on every read, as markdown text', async () => {
        const { backend, deps } = setup();
        const first = await backend.read(`/${ID}/check.md`);
        await backend.read(`/${ID}/check.md`);

        expect(first.error).toBeUndefined();
        expect(first.mimeType).toBe('text/markdown');
        expect(first.content).toBe(
          '# Template check: passed\n\nEvery field shows on the page and can be edited.\n',
        );
        expect(deps.check.checkTemplate).toHaveBeenCalledTimes(2);
        expect(deps.check.checkTemplate).toHaveBeenCalledWith(ID);
      });

      it('lists every failure of a template that fails', async () => {
        const { backend, deps } = setup();
        deps.check.checkTemplate.mockResolvedValue(failed);
        const result = await backend.read(`/${ID}/check.md`);

        expect(result.content).toContain('# Template check: not passed');
        expect(result.content).toContain(
          '- awards.*.name is not on the page. Print it\n- Second thing\n',
        );
        expect(result.content).toContain('Warning: the page is 40 px wider');
      });

      it('is returned by readRaw as the same text', async () => {
        const { backend, deps } = setup();
        deps.check.checkTemplate.mockResolvedValue(failed);
        const result = await backend.readRaw(`/${ID}/check.md`);

        const data = result.data as { mimeType: string; content: string };
        expect(data.mimeType).toBe('text/markdown');
        expect(data.content).toContain('# Template check: not passed');
      });

      it('returns an error when the check cannot run', async () => {
        const { backend, deps } = setup();
        deps.check.checkTemplate.mockRejectedValue(new Error('browser down'));
        const result = await backend.read(`/${ID}/check.md`);

        expect(result.error).toContain('browser down');
      });

      it('can be read for a public template of another user', async () => {
        const { backend, deps } = setup(
          makeRow({ auth0_user_id: 'auth0|other', is_public: true }),
        );
        const result = await backend.read(`/${ID}/check.md`);

        expect(result.error).toBeUndefined();
        expect(result.content).toContain('# Template check: passed');
        expect(deps.check.checkTemplate).toHaveBeenCalledWith(ID);
      });

      it('is not run for a template the user cannot see', async () => {
        const { backend, deps } = setup(null);
        const result = await backend.read(`/${ID}/check.md`);

        expect(result.error).toContain('not found');
        expect(deps.check.checkTemplate).not.toHaveBeenCalled();
      });

      it('waits for a write to the template in the same step, so it never reports on replaced content', async () => {
        const { backend, deps } = setup();
        let stored = 'old';
        deps.writer.writeFile.mockImplementation(
          async (_id: string, _user: string, _file: string, html: string) => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            stored = html;
            return { warnings: [] };
          },
        );
        const seen: string[] = [];
        deps.check.checkTemplate.mockImplementation(() => {
          seen.push(stored);
          return Promise.resolve({
            passed: true,
            photo: 'none',
            missing: [],
            overflowPx: 0,
          });
        });

        await Promise.all([
          backend.write(`/${ID}/layout.hbs`, 'new'),
          backend.read(`/${ID}/check.md`),
          backend.readRaw(`/${ID}/check.md`),
        ]);

        expect(seen).toEqual(['new', 'new']);
      });

      it('waits for a write before a preview is rendered', async () => {
        const { backend, deps } = setup();
        let stored = 'old';
        deps.writer.writeFile.mockImplementation(
          async (_id: string, _user: string, _file: string, html: string) => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            stored = html;
            return { warnings: [] };
          },
        );
        const seen: string[] = [];
        deps.previewService.generateTemplatePreviewById.mockImplementation(
          () => {
            seen.push(stored);
            return Promise.resolve([new Uint8Array([1])]);
          },
        );

        await Promise.all([
          backend.write(`/${ID}/layout.hbs`, 'new'),
          backend.read(`/${ID}/preview.png`),
        ]);

        expect(seen).toEqual(['new']);
      });

      it('is not run by ls, glob or grep', async () => {
        const { backend, deps } = setup();
        await backend.ls(`/${ID}/`);
        const found = await backend.glob('*.md', `/${ID}/`);
        await backend.grep('Template', '/');
        await backend.grep('Template', `/${ID}/`, '*.md');

        expect(found.files?.map((f) => f.path)).toEqual([`/${ID}/check.md`]);
        expect(deps.check.checkTemplate).not.toHaveBeenCalled();
      });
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
          `/${ID}/check.md`,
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
    it('hands the file to the write service and emits TEMPLATE_UPDATED', async () => {
      const { backend, deps, emitUiAction } = setup();
      const result = await backend.write(`/${ID}/layout.hbs`, '<div>new</div>');

      expect(result.error).toBeUndefined();
      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'layout.hbs',
        '<div>new</div>',
      );
      expect(emitUiAction).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'TEMPLATE_UPDATED',
          payload: { templateId: ID },
        }),
      );
    });

    it('passes section and css files by their path inside the template', async () => {
      const { backend, deps } = setup();
      await backend.write(`/${ID}/sections/summary.css`, '.a{}');
      await backend.write(`/${ID}/styles.css`, '.b{}');
      await backend.write(`/${ID}/variables.json`, '{}');

      expect(
        deps.writer.writeFile.mock.calls.map((c) => c.slice(0, 3)),
      ).toEqual([
        [ID, USER, 'sections/summary.css'],
        [ID, USER, 'styles.css'],
        [ID, USER, 'variables.json'],
      ]);
    });

    it('creates scene.js through the write service when the template has none', async () => {
      const { backend, deps } = setup();
      const result = await backend.write(
        `/${ID}/scene.js`,
        'export default {}',
      );

      expect(result.error).toBeUndefined();
      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'scene.js',
        'export default {}',
      );
    });

    it('returns the text of a refused scene.js', async () => {
      const { backend, deps, emitUiAction } = setup();
      deps.writer.writeFile.mockRejectedValue(
        new BadRequestException(
          'Scene check failed.\n\nErrors:\n1. no spots\n\nFix scene.js and write it again.',
        ),
      );
      const result = await backend.write(`/${ID}/scene.js`, 'x');

      expect(result.error).toContain('Scene check failed.');
      expect(result.error).toContain('1. no spots');
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('refuses to write scene.js of a public template', async () => {
      const { backend, deps } = setup(
        makeRow({ is_public: true, scene_js: 'export default {}' }),
      );
      const result = await backend.write(`/${ID}/scene.js`, 'x');

      expect(result.error).toContain('read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
    });

    it('reports the warnings of a write that went through', async () => {
      const { backend, deps } = setup();
      deps.writer.writeFile.mockResolvedValue({
        warnings: ['2 hardcoded color values (color: #fff)'],
      });
      const result = await backend.write(`/${ID}/styles.css`, 'a{color:#fff}');

      expect(result.metadata).toEqual({
        warnings: ['2 hardcoded color values (color: #fff)'],
      });
    });

    it('sends no metadata when there are no warnings', async () => {
      const { backend } = setup();
      const result = await backend.write(`/${ID}/styles.css`, 'a{}');

      expect(result.metadata).toBeUndefined();
    });

    it('returns the write service message and emits nothing on a failure', async () => {
      const { backend, deps, emitUiAction } = setup();
      deps.writer.writeFile.mockRejectedValue(
        new BadRequestException(
          'Validation failed for sections/skills.hbs.\n\nErrors:\n1. Handlebars syntax error',
        ),
      );
      const result = await backend.write(`/${ID}/sections/skills.hbs`, '<p/>');

      expect(result.error).toContain('1. Handlebars syntax error');
      expect(result.path).toBeUndefined();
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('refuses to write another user template', async () => {
      const { backend, deps, emitUiAction } = setup(
        makeRow({ auth0_user_id: 'auth0|other', is_public: false }),
      );
      const result = await backend.write(`/${ID}/layout.hbs`, '<div/>');

      expect(result.error).toContain('read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('refuses to write a public template, even the owner one', async () => {
      const { backend, deps } = setup(makeRow({ is_public: true }));
      const result = await backend.write(`/${ID}/styles.css`, 'a{}');

      expect(result.error).toContain('read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
    });

    it('points a read-only refusal at create_template, since Curri has no duplicate tool', async () => {
      const { backend } = setup(makeRow({ is_public: true }));
      const result = await backend.write(`/${ID}/styles.css`, 'a{}');

      expect(result.error).toContain('create_template');
      expect(result.error).not.toMatch(/duplicate/i);
    });

    it('refuses preview files', async () => {
      const { backend, deps } = setup();
      expect((await backend.write(`/${ID}/preview.png`, 'x')).error).toContain(
        'read-only',
      );
      expect(
        (await backend.write(`/${ID}/preview-2.png`, 'x')).error,
      ).toContain('read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
    });

    it('refuses to write or edit check.md, even for the owner', async () => {
      const { backend, deps } = setup();
      const written = await backend.write(`/${ID}/check.md`, 'x');
      const edited = await backend.edit(`/${ID}/check.md`, 'a', 'b');

      expect(written.error).toContain('check.md is read-only');
      expect(edited.error).toContain('check.md is read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
      expect(deps.check.checkTemplate).not.toHaveBeenCalled();
    });

    it('queues writes to one template, so parallel writes do not overwrite each other', async () => {
      const { backend, deps } = setup();
      const keys = ['about_me', 'experience', 'education', 'skills'];
      let stored: Record<string, string> = {};
      // Like the real service: read the whole object, yield, write it all back.
      deps.writer.writeFile.mockImplementation(
        async (_id: string, _user: string, file: string, html: string) => {
          const snapshot = { ...stored };
          await new Promise((resolve) => setTimeout(resolve, 5));
          stored = { ...snapshot, [file]: html };
          return { warnings: [] };
        },
      );

      const results = await Promise.all(
        keys.map((key) =>
          backend.write(`/${ID}/sections/${key}.hbs`, `<p>${key}</p>`),
        ),
      );

      expect(results.every((r) => r.error === undefined)).toBe(true);
      expect(Object.keys(stored).sort()).toEqual(
        keys.map((key) => `sections/${key}.hbs`).sort(),
      );
    });

    it('returns a failed write error and lets the next write on the template run', async () => {
      const { backend, deps } = setup();
      deps.writer.writeFile.mockRejectedValueOnce(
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
      expect(deps.writer.writeFile).toHaveBeenCalledTimes(3);
    });
  });

  describe('edit', () => {
    it('replaces text and writes the result through the write service', async () => {
      const { backend, deps } = setup();
      const result = await backend.edit(
        `/${ID}/styles.css`,
        'color: var(--c)',
        'color: var(--d)',
      );

      expect(result.error).toBeUndefined();
      expect(result.occurrences).toBe(1);
      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'styles.css',
        'body { color: var(--d); }',
      );
    });

    it('edits scene.js through the write service', async () => {
      const { backend, deps } = setup(
        makeRow({ scene_js: 'const a = 1;\nexport default {}' }),
      );
      const result = await backend.edit(`/${ID}/scene.js`, 'a = 1', 'a = 2');

      expect(result.error).toBeUndefined();
      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'scene.js',
        'const a = 2;\nexport default {}',
      );
    });

    it('cannot edit a scene.js that does not exist yet', async () => {
      const { backend, deps } = setup();
      const result = await backend.edit(`/${ID}/scene.js`, 'a', 'b');

      expect(result.error).toContain('not found');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
    });

    it('returns the scene check text when the edited scene.js is refused', async () => {
      const { backend, deps } = setup(
        makeRow({ scene_js: 'export default {}' }),
      );
      deps.writer.writeFile.mockRejectedValue(
        new BadRequestException('Scene check failed.\n\nErrors:\n1. boom'),
      );
      const result = await backend.edit(
        `/${ID}/scene.js`,
        'default',
        'default 1',
      );

      expect(result.error).toContain('Scene check failed.');
    });

    it('fails when the text is missing or ambiguous', async () => {
      const { backend, deps } = setup(
        makeRow({ global_css: 'a { x: 1; } b { x: 1; }' }),
      );
      const missing = await backend.edit(`/${ID}/styles.css`, 'zzz', 'y');
      const ambiguous = await backend.edit(`/${ID}/styles.css`, 'x: 1', 'x: 2');

      expect(missing.error).toContain('not found');
      expect(ambiguous.error).toContain('multiple occurrences');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();

      const all = await backend.edit(`/${ID}/styles.css`, 'x: 1', 'x: 2', true);
      expect(all.occurrences).toBe(2);
    });

    it('returns an error for another user template', async () => {
      const { backend, deps } = setup(
        makeRow({ auth0_user_id: 'auth0|other' }),
      );
      const result = await backend.edit(`/${ID}/styles.css`, 'a', 'b');

      expect(result.error).toContain('read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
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

    it('greps the same templates ls lists, the own ones first, past 200 newer public ones', async () => {
      const { backend, deps } = setup();
      const own = makeRow({
        id: 'own-old',
        global_css: 'a { color: red; }',
        updated_at: new Date('2020-01-01'),
      });
      const pub = Array.from({ length: 250 }, (_, i) =>
        makeRow({ id: `pub-${i}`, global_css: 'a { color: red; }' }),
      );
      deps.prisma.template.findMany.mockImplementation(
        ({
          where,
          take,
        }: {
          where: { id?: { in: string[] }; auth0_user_id?: string };
          take: number;
        }) => {
          if (where.id) {
            return Promise.resolve(
              [own, ...pub].filter((r) => where.id!.in.includes(r.id)),
            );
          }
          return Promise.resolve(
            (where.auth0_user_id === USER ? [own] : pub).slice(0, take),
          );
        },
      );

      const result = await backend.grep('color: red', '/');

      expect(result.matches?.[0].path).toBe('/own-old/styles.css');
      expect(result.matches).toHaveLength(200);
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

  describe('persona.json', () => {
    const [FIRST, SECOND] = SAMPLE_PERSONAS;
    const BORROWED = { cv: FIRST.cv, photo: SECOND.id };
    const OWN_PHOTO = {
      cv: FIRST.cv,
      photo_data: 'data:image/webp;base64,AAAA',
      photo_source: {
        page: 'https://unsplash.com/photos/a-b-Ab12',
        image: 'https://images.unsplash.com/photo-1-a',
        photographer: 'Jane Doe',
      },
    };
    const read = async (row: Record<string, unknown>) =>
      JSON.parse(
        (await setup(row).backend.read(`/${ID}/persona.json`))
          .content as string,
      ) as unknown;

    it('is listed, at the top level, only when the template has a persona', async () => {
      const without = await setup().backend.ls(`/${ID}/`);
      const withPersona = await setup(
        makeRow({ sample_persona: { persona: FIRST.id } }),
      ).backend.ls(`/${ID}/`);

      expect(without.files?.map((f) => f.path)).not.toContain(
        `/${ID}/persona.json`,
      );
      expect(withPersona.files?.map((f) => f.path)).toContain(
        `/${ID}/persona.json`,
      );
    });

    it('is not listed for a stored value that is malformed', async () => {
      const result = await setup(
        makeRow({ sample_persona: { persona: 'removed-persona' } }),
      ).backend.ls(`/${ID}/`);

      expect(result.files?.map((f) => f.path)).not.toContain(
        `/${ID}/persona.json`,
      );
    });

    it('reads a built-in persona and a borrowed portrait as stored, as pretty JSON', async () => {
      const row = makeRow({ sample_persona: BORROWED });
      const result = await setup(row).backend.read(`/${ID}/persona.json`);

      expect(result.mimeType).toBe('application/json');
      expect(result.content).toContain('"photo"');
      expect(await read(row)).toEqual(BORROWED);
      expect(
        await read(makeRow({ sample_persona: { persona: FIRST.id } })),
      ).toEqual({ persona: FIRST.id });
    });

    it('reads a persona with its own photo as {cv, photo_source}, never the photo', async () => {
      const row = makeRow({ sample_persona: OWN_PHOTO });
      const result = await setup(row).backend.read(`/${ID}/persona.json`);

      expect(await read(row)).toEqual({
        cv: FIRST.cv,
        photo_source: OWN_PHOTO.photo_source,
      });
      expect(result.content).not.toContain('photo_data');
      expect(result.content).not.toContain('base64');
    });

    it('does not find persona.json on a template without one', async () => {
      const result = await setup().backend.read(`/${ID}/persona.json`);

      expect(result.error).toContain('not found');
    });

    it('writes it through the write service, creating it when the template has none', async () => {
      const { backend, deps, emitUiAction } = setup();
      const result = await backend.write(
        `/${ID}/persona.json`,
        '{"persona":"x"}',
      );

      expect(result.error).toBeUndefined();
      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'persona.json',
        '{"persona":"x"}',
      );
      expect(emitUiAction).toHaveBeenCalled();
    });

    it('clears it with {}', async () => {
      const { backend, deps } = setup(
        makeRow({ sample_persona: { persona: FIRST.id } }),
      );
      await backend.write(`/${ID}/persona.json`, '{}');

      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'persona.json',
        '{}',
      );
    });

    it('returns the text of a refused persona', async () => {
      const { backend, deps, emitUiAction } = setup();
      deps.writer.writeFile.mockRejectedValue(
        new BadRequestException('Persona validation failed. Errors: 1. x'),
      );
      const result = await backend.write(`/${ID}/persona.json`, '{"cv":{}}');

      expect(result.error).toContain('Persona validation failed.');
      expect(emitUiAction).not.toHaveBeenCalled();
    });

    it('edits it by exact replacement and writes the whole file', async () => {
      const { backend, deps } = setup(
        makeRow({ sample_persona: { persona: FIRST.id } }),
      );
      const result = await backend.edit(
        `/${ID}/persona.json`,
        FIRST.id,
        SECOND.id,
      );

      expect(result.error).toBeUndefined();
      expect(deps.writer.writeFile).toHaveBeenCalledWith(
        ID,
        USER,
        'persona.json',
        JSON.stringify({ persona: SECOND.id }, null, 2),
      );
    });

    it('refuses to write it on a public template', async () => {
      const { backend, deps } = setup(makeRow({ is_public: true }));
      const result = await backend.write(`/${ID}/persona.json`, '{}');

      expect(result.error).toContain('read-only');
      expect(deps.writer.writeFile).not.toHaveBeenCalled();
    });
  });
});
