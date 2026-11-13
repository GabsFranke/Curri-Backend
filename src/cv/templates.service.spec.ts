import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { HandlebarsService } from './handlebars.service';
import type { PrismaService } from '../database/prisma.service';
import { TemplateRepository } from './repositories/template.repository';
import {
  AGENT_TEMPLATE_LIST_LIMIT,
  TemplatesService,
  VIEW_SCENE_SCALE,
  templateListNote,
} from './templates.service';
import { templateImagePath } from './template-thumbnail.store';

const BUCKET = 'https://storage.googleapis.com/b/';
const USER = 'auth0|user-1';
/** Where the thumbnail code puts template t1's preview. */
const OWN = `${BUCKET}thumbnails/auth0_user-1/templates/template-t1.jpg`;
/** A public template's preview: another object in the bucket. */
const FOREIGN = `${BUCKET}thumbnails/public/templates/template-public-1.jpg`;

describe('TemplatesService previews', () => {
  /** The service over mocks; `repositoryOf` gives it another repository. */
  const build = (repositoryOf?: (prisma: object) => unknown) => {
    const prisma = {
      template: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      cvMetadata: { findFirst: jest.fn() },
    };
    const repository = {
      deleteTemplate: jest.fn(() => Promise.resolve()),
      findTemplatesForUser: jest.fn(),
      findTemplateRows: jest.fn(),
    };
    const storage = {
      getPathFromUrl: jest.fn((url: string) => {
        if (!url.startsWith(BUCKET)) {
          throw new Error('Invalid GCS URL format.');
        }
        return url.slice(BUCKET.length);
      }),
      getCacheableUrl: jest.fn((key: string) =>
        Promise.resolve(`cached ${key}`),
      ),
      upload: jest.fn((_buffer: Buffer, path: string) =>
        Promise.resolve({ path, url: `${BUCKET}${path}` }),
      ),
      delete: jest.fn(() => Promise.resolve()),
      copy: jest.fn((_from: string, to: string) =>
        Promise.resolve({ path: to, url: `${BUCKET}${to}` }),
      ),
    };
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const debounce = { queueTemplateImages: jest.fn() };
    const service = new TemplatesService(
      prisma as never,
      (repositoryOf ? repositoryOf(prisma) : repository) as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      storage as never,
      {} as never,
      {} as never,
      debounce,
    );
    return { service, prisma, repository, storage, logger, debounce };
  };

  /** A template row of USER. */
  const template = (overrides: Record<string, unknown> = {}) => ({
    id: 't1',
    name: 'Mine',
    description: null,
    style_variables: {},
    preview_image_url: OWN,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    auth0_user_id: USER,
    is_public: false,
    ...overrides,
  });

  describe('deleteTemplate', () => {
    it('deletes the preview file of the deleted template', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(template());

      await service.deleteTemplate('t1', USER);

      expect(storage.delete.mock.calls).toEqual([
        ['thumbnails/auth0_user-1/templates/template-t1.jpg'],
      ]);
    });

    it('never deletes a file the preview key points at that is not its own', async () => {
      const { service, prisma, storage, logger } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: FOREIGN }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Not deleting an image of template t1: not one of its image files',
      );
    });

    it.each([
      // Names the thumbnail code used before October 29 2025.
      `${BUCKET}thumbnails/auth0|user-1/templates/template-t1.jpg`,
      `${BUCKET}thumbnails/auth0|user-1/template-t1.jpg`,
      `${BUCKET}thumbnails/auth0|user-1/template-t1-1761400000000.jpg`,
    ])('deletes its own preview under the older name %s', async (key) => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: key }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete).toHaveBeenCalledTimes(1);
    });

    it.each([
      `${BUCKET}thumbnails/auth0_user-1/templates/template-t12.jpg`,
      `${BUCKET}thumbnails/auth0_user-2/templates/template-t1.jpg`,
      `${BUCKET}thumbnails/public/templates/template-t1.jpg`,
      `${BUCKET}thumbnails/auth0_user-1/templates/template-t1.jpg/../../../x.jpg`,
      'https://example.com/thumbnails/auth0_user-1/templates/template-t1.jpg',
    ])('leaves %s alone', async (key) => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: key }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('deletes the public preview of a template that has no owner', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({
          auth0_user_id: null,
          preview_image_url: `${BUCKET}thumbnails/public/templates/template-t1.jpg`,
        }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete.mock.calls).toEqual([
        ['thumbnails/public/templates/template-t1.jpg'],
      ]);
    });
  });

  describe('getThumbnailSignedUrl', () => {
    it("signs the template's own preview", async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue(template());

      await expect(service.getThumbnailSignedUrl('t1')).resolves.toBe(
        `cached ${OWN}`,
      );
    });

    it('signs no file the preview key points at that is not its own', async () => {
      const { service, prisma, storage, logger } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: FOREIGN }),
      );

      await expect(service.getThumbnailSignedUrl('t1')).rejects.toThrow(
        NotFoundException,
      );
      expect(storage.getCacheableUrl).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Not signing the preview of template t1: not one of its thumbnail files',
      );
    });
  });

  describe('getTemplatesForUser', () => {
    it('signs own previews, and neither signs nor passes on a key that is not', async () => {
      const { service, repository, storage } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [
          template(),
          template({ id: 't3', preview_image_url: FOREIGN }),
        ],
        total: 2,
      });

      const result = await service.getTemplatesForUser(USER, 1, 10);

      expect(storage.getCacheableUrl.mock.calls).toEqual([[OWN]]);
      expect(
        result.data.map(({ preview_image_url, thumbnailUrl }) => ({
          preview_image_url,
          thumbnailUrl,
        })),
      ).toEqual([
        { preview_image_url: OWN, thumbnailUrl: `cached ${OWN}` },
        { preview_image_url: null, thumbnailUrl: undefined },
      ]);
    });

    it('takes a style id, with-photo and without-photo as a group', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [],
        total: 0,
      });

      for (const group of ['modern', '3d', 'with-photo', 'without-photo']) {
        await service.getTemplatesForUser(
          USER,
          1,
          10,
          undefined,
          undefined,
          group,
        );
      }

      expect(repository.findTemplatesForUser).toHaveBeenCalledTimes(4);
    });

    it('refuses a group that is no style id', async () => {
      const { service, repository } = build();

      await expect(
        service.getTemplatesForUser(
          USER,
          1,
          10,
          undefined,
          undefined,
          'Bad Group!',
        ),
      ).rejects.toThrow('Unknown template group "Bad Group!"');
      expect(repository.findTemplatesForUser).not.toHaveBeenCalled();
    });
  });

  describe('getTemplateRows', () => {
    const PUBLIC = FOREIGN;
    /** A public template of the Curri account with a card of its own. */
    const publicTemplate = (id: string) =>
      template({
        id,
        name: id,
        auth0_user_id: null,
        is_public: true,
        preview_image_url: `${BUCKET}${templateImagePath(null, id)}`,
        styleRelations: [
          { style_id: 'modern', style: { id: 'modern', name: 'Modern' } },
        ],
      });
    const found = (templates: unknown[], totalRows = 1) => ({
      rows: [
        { group: 'modern', label: 'Modern', total: 2, templateIds: ['a'] },
      ],
      templates,
      totalRows,
    });

    it('refuses an unknown by and an unknown sort, without a query', async () => {
      const { service, repository } = build();

      await expect(service.getTemplateRows('color')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.getTemplateRows(undefined as never)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.getTemplateRows('style', { sort: 'random' }),
      ).rejects.toThrow('Unknown template sort "random"');
      expect(repository.findTemplateRows).not.toHaveBeenCalled();
    });

    it('asks for 6 rows of 6 cards from the start, newest first, by default', async () => {
      const { service, repository } = build();
      repository.findTemplateRows.mockResolvedValue(found([]));

      await service.getTemplateRows('style');

      expect(repository.findTemplateRows).toHaveBeenCalledWith('style', {
        offset: 0,
        rows: 6,
        cards: 6,
        sort: 'newest',
        photo: false,
        styleIds: undefined,
      });
    });

    it('clamps the offset, the rows and the cards', async () => {
      const { service, repository } = build();
      repository.findTemplateRows.mockResolvedValue(found([]));

      await service.getTemplateRows('photo', {
        offset: -5,
        rows: 99,
        cards: 0,
        sort: 'name_desc',
        photo: true,
        styleIds: ['modern'],
      });
      await service.getTemplateRows('photo', { rows: 0, cards: 50 });

      expect(repository.findTemplateRows.mock.calls).toEqual([
        [
          'photo',
          {
            offset: 0,
            rows: 20,
            cards: 1,
            sort: 'name_desc',
            photo: true,
            styleIds: ['modern'],
          },
        ],
        ['photo', expect.objectContaining({ offset: 0, rows: 1, cards: 12 })],
      ]);
    });

    it('maps the templates like the list and signs their own cards', async () => {
      const { service, repository, storage } = build();
      const a = publicTemplate('a');
      repository.findTemplateRows.mockResolvedValue(found([a]));

      const result = await service.getTemplateRows('style');

      expect(result.rows).toEqual(found([]).rows);
      expect(result.templates).toHaveLength(1);
      expect(result.templates[0]).toMatchObject({
        id: 'a',
        styleIds: ['modern'],
        styles: [{ id: 'modern', name: 'Modern' }],
        thumbnailUrl: `cached ${a.preview_image_url}`,
      });
      expect(result.templates[0]).not.toHaveProperty('groups');
      expect(storage.getCacheableUrl).toHaveBeenCalledWith(a.preview_image_url);
    });

    it('does not pass on a card that is not the template own file', async () => {
      const { service, repository } = build();
      repository.findTemplateRows.mockResolvedValue(
        found([{ ...publicTemplate('a'), preview_image_url: PUBLIC }]),
      );

      const { templates } = await service.getTemplateRows('style');

      expect(templates[0].preview_image_url).toBeNull();
      expect(templates[0].thumbnailUrl).toBeUndefined();
    });

    it('gives the next offset while rows are left and null at the end', async () => {
      const { service, repository } = build();
      repository.findTemplateRows.mockResolvedValue(found([], 15));

      expect(
        (await service.getTemplateRows('style', { offset: 0, rows: 6 }))
          .nextOffset,
      ).toBe(6);
      expect(
        (await service.getTemplateRows('style', { offset: 6, rows: 6 }))
          .nextOffset,
      ).toBe(12);
      const last = await service.getTemplateRows('style', {
        offset: 12,
        rows: 6,
      });
      expect(last.nextOffset).toBeNull();
      expect(last.totalRows).toBe(15);
      expect(
        (await service.getTemplateRows('style', { offset: 9, rows: 6 }))
          .nextOffset,
      ).toBeNull();
    });
  });

  describe('photo spot and check summary on the DTO', () => {
    const checked = {
      passed: false,
      photo: 'covered',
      fields: [
        { path: 'summary', status: 'missing' },
        { path: 'about_me.email', status: 'not_editable' },
        { path: 'about_me.phone', status: 'ok' },
      ],
      missing: ['x'],
      overflowPx: 0,
    };
    const expectedSummary = {
      missing_fields: ['summary'],
      not_editable_fields: ['about_me.email'],
      photo: 'covered',
      render_failed: false,
    };

    it('getTemplateById carries both fields and never the report itself', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ has_photo_spot: true, check_report: checked }),
      );

      const dto = await service.getTemplateById('t1');

      expect(dto.has_photo_spot).toBe(true);
      expect(dto.check).toEqual(expectedSummary);
      expect(dto).not.toHaveProperty('check_report');
    });

    it('is a null check for a template that was never checked', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ has_photo_spot: false, check_report: null }),
      );

      const dto = await service.getTemplateById('t1');

      expect(dto.has_photo_spot).toBe(false);
      expect(dto.check).toBeNull();
    });

    it('the available templates carry both fields', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([
        template({ has_photo_spot: true, check_report: checked }),
      ]);

      const [dto] = await service.getAvailableTemplates(USER);

      expect(dto.has_photo_spot).toBe(true);
      expect(dto.check).toEqual(expectedSummary);
      expect(dto).not.toHaveProperty('check_report');
    });

    it('the list route adds thumbnailUrl and passes both fields through', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [template({ has_photo_spot: true, check_report: checked })],
        total: 1,
      });

      const { data } = await service.getTemplatesForUser(USER, 1, 10);

      expect(data[0].thumbnailUrl).toBe(`cached ${OWN}`);
      expect(data[0].has_photo_spot).toBe(true);
      expect(data[0].check).toEqual(expectedSummary);
      expect(data[0]).not.toHaveProperty('check_report');
    });
  });

  describe('duplicateTemplate (through the repository)', () => {
    /** The service over the real repository, duplicating `original` as t2. */
    const duplicating = (original: ReturnType<typeof template>) => {
      const built = build(
        (prisma) => new TemplateRepository(prisma as PrismaService),
      );
      const { findUnique, findFirst, create } = built.prisma.template;
      let copy: Record<string, unknown> = {};
      findFirst.mockResolvedValue({ ...original, styleRelations: [] });
      create.mockImplementation(({ data }: { data: object }) => {
        copy = { ...data, id: 't2', auth0_user_id: USER };
        return Promise.resolve(copy);
      });
      findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === original.id ? original : copy),
      );
      return built;
    };

    /** The data the copy was created with. */
    const createdData = (create: jest.Mock) =>
      (create.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;

    it("creates the copy with no preview, then gives it a copy of the original's own file", async () => {
      const { service, prisma, storage } = duplicating(template());

      await service.duplicateTemplate('t1', USER);

      expect(createdData(prisma.template.create).preview_image_url).toBeNull();
      // An old .jpg stays a .jpg, at a new path of the copy's own
      expect(storage.copy.mock.calls).toEqual([
        [
          'thumbnails/auth0_user-1/templates/template-t1.jpg',
          expect.stringMatching(
            /^thumbnails\/auth0_user-1\/templates\/template-t2-[0-9a-z]+\.jpg$/,
          ),
        ],
      ]);
      expect(prisma.template.update).toHaveBeenCalledWith({
        where: { id: 't2' },
        data: {
          preview_image_url: expect.stringMatching(
            /template-t2-[0-9a-z]+\.jpg$/,
          ),
        },
      });
    });

    it('copies a WebP card as a WebP and gives the copy no page images', async () => {
      const webp = `${BUCKET}thumbnails/auth0_user-1/templates/template-t1-abc12345.webp`;
      const { service, prisma, storage } = duplicating(
        template({
          preview_image_url: webp,
          preview_pages: [webp.replace('.webp', '-p1.webp')],
        }),
      );

      await service.duplicateTemplate('t1', USER);

      expect(storage.copy).toHaveBeenCalledTimes(1);
      expect(storage.copy.mock.calls[0][1]).toMatch(
        /template-t2-[0-9a-z]+\.webp$/,
      );
      expect(createdData(prisma.template.create)).not.toHaveProperty(
        'preview_pages',
      );
    });

    it('copies no file the preview key points at that is not its own, and the copy keeps no key', async () => {
      const { service, prisma, storage } = duplicating(
        template({ preview_image_url: FOREIGN }),
      );

      await service.duplicateTemplate('t1', USER);

      expect(createdData(prisma.template.create).preview_image_url).toBeNull();
      expect(storage.copy).not.toHaveBeenCalled();
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('answers 404 for a template that does not exist', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue(null);

      await expect(service.duplicateTemplate('gone', USER)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('answers 500, not 400, when the database fails', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockRejectedValue(
        new Error('connection lost'),
      );

      await expect(service.duplicateTemplate('t1', USER)).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('has_photo_spot through the repository', () => {
    const repositoryOver = () => {
      const create = jest.fn(({ data }: { data: object }) =>
        Promise.resolve({ id: 'new', ...data }),
      );
      const repository = new TemplateRepository({
        template: { create },
      } as unknown as PrismaService);
      return { repository, create };
    };
    const created = (create: jest.Mock) =>
      (create.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;
    const dto = (layout_html: string, sections: Record<string, string> = {}) =>
      ({
        name: 'T',
        style_variables: {},
        layout_html,
        sections,
      }) as never;

    it('createTemplate sets it from the layout', async () => {
      const { repository, create } = repositoryOver();
      await repository.createTemplate(
        USER,
        dto('<img src="{{about_me.photo}}">'),
      );
      expect(created(create).has_photo_spot).toBe(true);
    });

    it('createTemplate sets it from a section the layout places', async () => {
      const { repository, create } = repositoryOver();
      await repository.createTemplate(
        USER,
        dto('<div>{{#> section "about_me"}}{{/section}}</div>', {
          about_me: '<img src="{{about_me.photo}}">',
        }),
      );
      expect(created(create).has_photo_spot).toBe(true);
    });

    it('createTemplate leaves it false without a photo spot', async () => {
      const { repository, create } = repositoryOver();
      await repository.createTemplate(USER, dto('<div>{{summary}}</div>'));
      expect(created(create).has_photo_spot).toBe(false);
    });

    it.each([true, false])('duplicateTemplate copies %s', async (value) => {
      const { service, prisma } = build(
        (p) => new TemplateRepository(p as PrismaService),
      );
      prisma.template.findFirst.mockResolvedValue({
        ...template(),
        has_photo_spot: value,
        styleRelations: [],
      });
      prisma.template.create.mockImplementation(({ data }: { data: object }) =>
        Promise.resolve({ ...data, id: 't2', auth0_user_id: USER }),
      );
      prisma.template.findUnique.mockResolvedValue({
        id: 't2',
        auth0_user_id: USER,
        preview_image_url: null,
      });

      await service.duplicateTemplate('t1', USER);

      expect(created(prisma.template.create).has_photo_spot).toBe(value);
    });
  });

  describe('who may read, use or change a template', () => {
    const OTHER = 'auth0|user-2';
    /** A row as the service selects it. */
    const row = (overrides: Record<string, unknown> = {}) => ({
      auth0_user_id: OTHER,
      is_public: false,
      ...overrides,
    });

    describe('assertCanReadTemplate', () => {
      it('is a not found for a template that does not exist', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(null);

        await expect(service.assertCanReadTemplate('t1', USER)).rejects.toThrow(
          NotFoundException,
        );
      });

      it("refuses another user's private template", async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(row());
        prisma.cvMetadata.findFirst.mockResolvedValue(null);

        await expect(service.assertCanReadTemplate('t1', USER)).rejects.toThrow(
          ForbiddenException,
        );
      });

      it('lets the owner read a private template', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(
          row({ auth0_user_id: USER }),
        );

        await expect(
          service.assertCanReadTemplate('t1', USER),
        ).resolves.toBeUndefined();
      });

      it('lets any user read a public template', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(row({ is_public: true }));

        await expect(
          service.assertCanReadTemplate('t1', USER),
        ).resolves.toBeUndefined();
      });

      it('lets a user read a private template one of their CVs uses', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(row());
        prisma.cvMetadata.findFirst.mockResolvedValue({ id: 'cv-1' });

        await expect(
          service.assertCanReadTemplate('t1', USER),
        ).resolves.toBeUndefined();
        expect(prisma.cvMetadata.findFirst).toHaveBeenCalledWith({
          where: { template_id: 't1', auth0_user_id: USER },
          select: { id: true },
        });
      });
    });

    describe('assertCanUseTemplate', () => {
      it('refuses a private template of someone else even when a CV of the user already uses it', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(row());
        prisma.cvMetadata.findFirst.mockResolvedValue({ id: 'cv-1' });

        await expect(service.assertCanUseTemplate('t1', USER)).rejects.toThrow(
          ForbiddenException,
        );
        expect(prisma.cvMetadata.findFirst).not.toHaveBeenCalled();
      });

      it('is a not found for a template that does not exist', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(null);

        await expect(service.assertCanUseTemplate('t1', USER)).rejects.toThrow(
          NotFoundException,
        );
      });

      it.each([
        ['own', { auth0_user_id: USER }],
        ['public', { is_public: true }],
      ])('lets the user use a %s template', async (_name, overrides) => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(row(overrides));

        await expect(
          service.assertCanUseTemplate('t1', USER),
        ).resolves.toBeUndefined();
      });
    });

    describe('assertOwnsTemplate', () => {
      it('lets the owner through, even for a public template', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(
          row({ auth0_user_id: USER, is_public: true }),
        );

        await expect(
          service.assertOwnsTemplate('t1', USER),
        ).resolves.toBeUndefined();
      });

      it.each([
        ['private', false],
        ['public', true],
      ])('refuses a %s template of someone else', async (_name, isPublic) => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(
          row({ is_public: isPublic }),
        );

        await expect(service.assertOwnsTemplate('t1', USER)).rejects.toThrow(
          ForbiddenException,
        );
      });

      it('is a not found for a template that does not exist', async () => {
        const { service, prisma } = build();
        prisma.template.findUnique.mockResolvedValue(null);

        await expect(service.assertOwnsTemplate('t1', USER)).rejects.toThrow(
          NotFoundException,
        );
      });
    });
  });

  describe('listing templates', () => {
    const rows = [
      template({ id: 'own', name: 'Own' }),
      template({
        id: 'pub',
        name: 'Pub',
        auth0_user_id: null,
        is_public: true,
      }),
      template({ id: 'theirs', name: 'Theirs', auth0_user_id: 'auth0|user-2' }),
    ];

    it('lists only the own and the public templates for a user', async () => {
      const { service, prisma } = build();
      type Condition = { auth0_user_id?: string; is_public?: boolean };
      prisma.template.findMany.mockImplementation(
        ({ where }: { where: { OR?: Condition[] } }) =>
          Promise.resolve(
            rows.filter(
              (r) =>
                !where.OR ||
                where.OR.some(
                  (c) =>
                    c.auth0_user_id === r.auth0_user_id ||
                    c.is_public === r.is_public,
                ),
            ),
          ),
      );

      const result = await service.getAvailableTemplates(USER);

      expect(result.map((t) => t.id)).toEqual(['own', 'pub']);
    });

    it('lists every template for a script', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue(rows);

      const result = await service.getAllTemplatesForScripts();

      expect(result.map((t) => t.id)).toEqual(['own', 'pub', 'theirs']);
      expect(prisma.template.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
    });
  });

  describe('updateTemplate', () => {
    /** The service over a repository that returns the row. */
    const updating = () => {
      const built = build();
      Object.assign(built.repository, {
        updateTemplate: jest.fn(() => Promise.resolve(template())),
      });
      return { ...built, queued: built.debounce.queueTemplateImages };
    };

    it('queues the card and the page images when the style variables change', async () => {
      const { service, queued } = updating();
      Object.assign(service['styleGenerationService'], {
        isValidStyleVariables: () => true,
      });

      await service.updateTemplate('t1', USER, {
        style_variables: { typography: {}, colors: {}, layout: {} },
      });

      expect(queued).toHaveBeenCalledTimes(1);
      expect(queued).toHaveBeenCalledWith('t1');
    });

    it('leaves the thumbnail alone for a rename', async () => {
      const { service, prisma, queued } = updating();
      prisma.template.findFirst.mockResolvedValue(null);

      await service.updateTemplate('t1', USER, { name: 'Renamed' });

      expect(queued).not.toHaveBeenCalled();
    });
  });

  describe('createTemplate', () => {
    it('queues the card and the page images once, not rendering in the request', async () => {
      const { service, repository, debounce } = build();
      Object.assign(repository, {
        createTemplate: jest.fn(() => Promise.resolve(template())),
      });
      Object.assign(service['styleGenerationService'], {
        isValidStyleVariables: () => true,
      });
      const render = jest.spyOn(service, 'generateAndUploadThumbnail');

      await service.createTemplate(USER, {
        name: 'New',
        style_variables: {},
      } as never);

      expect(debounce.queueTemplateImages).toHaveBeenCalledTimes(1);
      expect(debounce.queueTemplateImages).toHaveBeenCalledWith('t1');
      expect(render).not.toHaveBeenCalled();
    });
  });

  describe('queueImageGeneration', () => {
    it('logs a queue that throws, so the saved template still answers', () => {
      const { service, debounce, logger } = build();
      debounce.queueTemplateImages.mockImplementation(() => {
        throw new Error('stopped');
      });

      expect(() => service.queueImageGeneration('t1')).not.toThrow();
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('t1'));
    });
  });
  describe('listTemplatesForAgent', () => {
    const agentRow = (id: string, owner: string | null, overrides = {}) => ({
      id,
      name: `Name ${id}`,
      description: 'A description',
      is_public: owner === null,
      auth0_user_id: owner,
      ...overrides,
    });

    /** The service over a Prisma fake: the own query (a clause with the caller's id) and the rest. */
    const listing = (own: unknown[], others: unknown[], total: number) => {
      const built = build();
      built.prisma.template.count.mockResolvedValue(total);
      built.prisma.template.findMany.mockImplementation(
        ({
          where,
          take,
        }: {
          where: { AND: Array<Record<string, unknown>> };
          take: number;
        }) =>
          Promise.resolve(
            (where.AND[1].auth0_user_id === USER ? own : others).slice(0, take),
          ),
      );
      return built;
    };

    it('lists the own templates first and the public ones after, with only the fields it prints', async () => {
      const { service, prisma } = listing(
        [agentRow('mine', USER)],
        [agentRow('pub', null)],
        2,
      );

      const result = await service.listTemplatesForAgent(USER);

      expect(result.total).toBe(2);
      expect(
        result.templates.map((t) => [t.id, t.is_owner, t.is_public]),
      ).toEqual([
        ['mine', true, false],
        ['pub', false, true],
      ]);
      for (const [args] of prisma.template.findMany.mock.calls as Array<
        [{ select: Record<string, boolean> }]
      >) {
        expect(Object.keys(args.select).sort()).toEqual([
          'auth0_user_id',
          'description',
          'id',
          'is_public',
          'name',
        ]);
      }
    });

    it('stops at 30 however many exist, reading only what fits after the own ones', async () => {
      const many = (prefix: string, owner: string | null, n: number) =>
        Array.from({ length: n }, (_, i) => agentRow(`${prefix}${i}`, owner));
      const { service, prisma } = listing(
        many('own', USER, 4),
        many('pub', null, 500),
        504,
      );

      const result = await service.listTemplatesForAgent(USER);

      expect(result.templates).toHaveLength(AGENT_TEMPLATE_LIST_LIMIT);
      expect(result.templates[3].id).toBe('own3');
      expect(result.templates[4].id).toBe('pub0');
      expect(result.total).toBe(504);
      const takes = (
        prisma.template.findMany.mock.calls as Array<[{ take: number }]>
      ).map(([args]) => args.take);
      expect(takes).toEqual([30, 26]);
    });

    it('skips the public read when the own templates fill the list', async () => {
      const { service, prisma } = listing(
        Array.from({ length: 40 }, (_, i) => agentRow(`own${i}`, USER)),
        [agentRow('pub', null)],
        41,
      );

      const result = await service.listTemplatesForAgent(USER);

      expect(result.templates).toHaveLength(30);
      expect(prisma.template.findMany).toHaveBeenCalledTimes(1);
    });

    it('narrows by group and by search, on both reads and the count', async () => {
      const { service, prisma } = listing([], [], 0);

      await service.listTemplatesForAgent(USER, {
        group: 'ats',
        search: '  compact  ',
      });

      const narrowed = expect.objectContaining({
        AND: [
          expect.objectContaining({ is_public: true }),
          expect.objectContaining({ OR: expect.any(Array) }),
        ],
      });
      expect(prisma.template.count).toHaveBeenCalledWith({ where: narrowed });
      for (const [args] of prisma.template.findMany.mock.calls as Array<
        [{ where: { AND: unknown[] } }]
      >) {
        expect(args.where.AND[0]).toEqual(narrowed);
      }
    });

    it('lists only the own templates for the yours group', async () => {
      const { service, prisma } = listing([agentRow('mine', USER)], [], 1);

      await service.listTemplatesForAgent(USER, { group: 'yours' });

      expect(prisma.template.count).toHaveBeenCalledWith({
        where: { AND: [{ auth0_user_id: USER }] },
      });
    });

    it('refuses a group that does not exist', async () => {
      const { service } = listing([], [], 0);

      await expect(
        service.listTemplatesForAgent(USER, { group: 'Bad Group!' }),
      ).rejects.toThrow('Unknown template group');
    });

    it('cuts a long description', async () => {
      const { service } = listing(
        [agentRow('mine', USER, { description: 'x'.repeat(5000) })],
        [],
        1,
      );

      const { templates } = await service.listTemplatesForAgent(USER);

      expect(templates[0].description).toHaveLength(163);
      expect(templates[0].description?.endsWith('...')).toBe(true);
    });
  });

  describe('templateListNote', () => {
    it('is empty when everything is shown', () => {
      expect(templateListNote(12, 12)).toBe('');
    });

    it('says how many are left out and how to narrow', () => {
      const note = templateListNote(30, 500);

      expect(note).toContain('470 more');
      expect(note).toContain('group (yours, with-photo)');
      expect(note).toContain('search');
    });
  });
});

describe('TemplatesService composeTemplate scenes', () => {
  const PNG = 'data:image/png;base64,AAAA';
  const BAKED = { url: PNG, as: 'img' as const };
  const composedOf = () => ({
    html: '<div data-scene="hero"></div>',
    css: '',
    variables: { colors: { accent: '#fff' } },
    scene_js: 'export default {}',
    metadata: { emptySections: [], undefinedVariables: [] },
  });

  const build = (composed: object, bake: jest.Mock) => {
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const composition = {
      composeTemplate: jest.fn(() => Promise.resolve(composed)),
    };
    const service = new TemplatesService(
      {} as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      composition as never,
      {} as never,
      {} as never,
      { bake } as never,
    );
    return { service, logger };
  };

  it('puts the baked picture into the html, baked from the style variables', async () => {
    const bake = jest.fn(() => Promise.resolve({ hero: BAKED }));
    const composed = composedOf();
    const { service } = build(composed, bake);

    const result = await service.composeTemplate('t1');

    expect(bake).toHaveBeenCalledWith('export default {}', composed.variables, {
      scale: 1,
      untrusted: true,
    });
    expect(result.html).toContain(
      '<div data-scene="hero"><img class="cv-scene"',
    );
    expect(result.html).toContain(`src="${PNG}"`);
  });

  it("bakes a seed template's scene trusted", async () => {
    const bake = jest.fn(() => Promise.resolve({ hero: BAKED }));
    const composed = { ...composedOf(), scene_trusted: true };
    const { service } = build(composed, bake);

    await service.composeTemplate('t1');

    expect(bake).toHaveBeenCalledWith('export default {}', composed.variables, {
      scale: 1,
      untrusted: false,
    });
  });

  it("bakes a user's scene untrusted", async () => {
    const bake = jest.fn(() => Promise.resolve({ hero: BAKED }));
    const composed = { ...composedOf(), scene_trusted: false };
    const { service } = build(composed, bake);

    await service.composeTemplate('t1');

    expect(bake).toHaveBeenCalledWith('export default {}', composed.variables, {
      scale: 1,
      untrusted: true,
    });
  });

  it('does not change the composed object the composition service returned', async () => {
    const composed = composedOf();
    const bake = jest.fn(() => Promise.resolve({ hero: BAKED }));
    const { service } = build(composed, bake);

    const result = await service.composeTemplate('t1');

    expect(result).not.toBe(composed);
    expect(composed.html).toBe('<div data-scene="hero"></div>');
  });

  it('returns the html as it was, and warns, when the bake fails', async () => {
    const composed = composedOf();
    const bake = jest.fn(() => Promise.reject(new Error('no gl\nstack line')));
    const { service, logger } = build(composed, bake);

    const result = await service.composeTemplate('t1');

    expect(result.html).toBe(composed.html);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no gl'));
    expect(logger.warn).toHaveBeenCalledWith(
      expect.not.stringContaining('stack line'),
    );
  });

  it('does not bake a template without a scene file', async () => {
    const bake = jest.fn();
    const { service } = build({ ...composedOf(), scene_js: null }, bake);

    const result = await service.composeTemplate('t1');

    expect(bake).not.toHaveBeenCalled();
    expect(result.html).toBe('<div data-scene="hero"></div>');
  });
});

describe('TemplatesService composeTemplate options and the view render', () => {
  const PNG = 'data:image/png;base64,AAAA';
  const composedOf = () => ({
    html: '<div data-scene="hero"></div><p>{{about_me.full_name}}</p>',
    css: '',
    variables: { colors: { accent: '#fff' } },
    scene_js: 'export default {}',
    metadata: { emptySections: [], undefinedVariables: [] },
  });

  const build = (bake: jest.Mock) => {
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const composed = composedOf();
    const composition = {
      composeTemplate: jest.fn(() => Promise.resolve(composed)),
    };
    const prisma = {
      template: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      new HandlebarsService(),
      {} as never,
      composition as never,
      {} as never,
      {} as never,
      { bake } as never,
    );
    return { service, composed };
  };
  const bakeOk = () =>
    jest.fn(() => Promise.resolve({ hero: { url: PNG, as: 'img' } }));

  it('bakes the given variables at the given scale', async () => {
    const bake = bakeOk();
    const { service } = build(bake);
    const variables = { colors: { accent: '#123456' } };

    await service.composeTemplate('t1', {
      variables: variables as never,
      scale: 0.5,
    });

    expect(bake).toHaveBeenCalledWith('export default {}', variables, {
      scale: 0.5,
      untrusted: true,
    });
  });

  it("bakes the template's own variables at scale 1 by default", async () => {
    const bake = bakeOk();
    const { service, composed } = build(bake);

    await service.composeTemplate('t1');

    expect(bake).toHaveBeenCalledWith('export default {}', composed.variables, {
      scale: 1,
      untrusted: true,
    });
  });

  it('draws nothing with scenes: false', async () => {
    const bake = bakeOk();
    const { service, composed } = build(bake);

    const result = await service.composeTemplate('t1', { scenes: false });

    expect(bake).not.toHaveBeenCalled();
    expect(result.html).toBe(composed.html);
  });

  it('renders with the request style_variables at the view scale', async () => {
    const bake = bakeOk();
    const { service } = build(bake);
    const variables = { colors: { accent: '#abcdef' } };

    const { html } = await service.renderTemplate(
      't1',
      'user',
      { about_me: { full_name: 'Ann' } },
      undefined,
      undefined,
      variables as never,
    );

    expect(VIEW_SCENE_SCALE).toBe(0.64);
    expect(bake).toHaveBeenCalledWith('export default {}', variables, {
      scale: VIEW_SCENE_SCALE,
      untrusted: true,
    });
    expect(html).toContain('class="cv-scene"');
  });

  it('draws no pictures when the render asks for scenes: false', async () => {
    const bake = bakeOk();
    const { service } = build(bake);

    const { html } = await service.renderTemplate(
      't1',
      'user',
      { about_me: { full_name: 'Ann' } },
      undefined,
      undefined,
      undefined,
      false,
    );

    expect(bake).not.toHaveBeenCalled();
    expect(html).not.toContain('class="cv-scene"');
  });

  it('refuses style_variables over 64 KB with a 400', async () => {
    const bake = bakeOk();
    const { service } = build(bake);
    const big = { colors: { x: 'a'.repeat(70 * 1024) } };

    await expect(
      service.renderTemplate(
        't1',
        'user',
        {},
        undefined,
        undefined,
        big as never,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(bake).not.toHaveBeenCalled();
  });
});
