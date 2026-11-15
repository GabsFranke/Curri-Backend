import { BadRequestException } from '@nestjs/common';
import { TemplatesService } from './templates.service';

const BUCKET = 'https://storage.googleapis.com/b/';
const USER = 'auth0|user-1';
const FOLDER = 'thumbnails/auth0_user-1/templates';
const url = (path: string) => `${BUCKET}${path}`;
const OLD_JPG = url(`${FOLDER}/template-t1.jpg`);
const CARD = url(`${FOLDER}/template-t1-abc12345.webp`);
const PAGE_1 = url(`${FOLDER}/template-t1-abc12345-p1.webp`);
const PAGE_2 = url(`${FOLDER}/template-t1-abc12345-p2.webp`);
const CARD_ES = url(`${FOLDER}/template-t1-abc12345-es.webp`);
const PAGE_1_ES = url(`${FOLDER}/template-t1-abc12345-es-p1.webp`);
const PAGE_2_ES = url(`${FOLDER}/template-t1-abc12345-es-p2.webp`);
const FOREIGN = url('thumbnails/public/templates/template-other-abc12345.webp');

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 't1',
  name: 'Mine',
  description: null,
  description_translations: null,
  localized_previews: null,
  preview_image_url: CARD,
  preview_pages: [PAGE_1, PAGE_2],
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
  auth0_user_id: USER,
  is_public: false,
  has_photo_spot: false,
  check_report: null,
  styleRelations: [],
  ...overrides,
});

function build() {
  const prisma = {
    // count: the template's place among its owner's, which picks its sample persona
    template: {
      findUnique: jest.fn(),
      count: jest.fn(() => Promise.resolve(0)),
    },
    $executeRaw: jest.fn(() => Promise.resolve(1)),
    $queryRaw: jest.fn(() => Promise.resolve([{ found: 1 }])),
  };
  const repository = { findTemplatesForUser: jest.fn() };
  const storage = {
    getPathFromUrl: jest.fn((key: string) => {
      if (!key.startsWith(BUCKET)) throw new Error('Invalid GCS URL format.');
      return key.slice(BUCKET.length);
    }),
    getCacheableUrl: jest.fn((key: string) => Promise.resolve(`cached ${key}`)),
    upload: jest.fn((_buffer: Buffer, path: string) =>
      Promise.resolve({ path, url: url(path) }),
    ),
    delete: jest.fn(() => Promise.resolve()),
  };
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const thumbnails = {
    generateThumbnail: jest.fn(() => Promise.resolve(Buffer.from('webp'))),
  };
  const handlebars = {
    compile: jest.fn(() => '<div>'.padEnd(200, 'x')),
  };
  const composition = {
    composeTemplate: jest.fn(() =>
      Promise.resolve({ html: '<p/>', css: 'css', variables: { v: 1 } }),
    ),
  };
  const service = new TemplatesService(
    prisma as never,
    repository as never,
    {} as never,
    logger as never,
    thumbnails as never,
    handlebars as never,
    storage as never,
    composition as never,
    {} as never,
    {} as never,
  );
  return { service, prisma, repository, storage, thumbnails };
}

describe('TemplatesService images', () => {
  describe('the list', () => {
    it('returns the card and page image URLs, which are the same on every call', async () => {
      const { service, repository, storage } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [row()],
        total: 1,
      });

      const first = await service.getTemplatesForUser(USER, 1, 10);
      const second = await service.getTemplatesForUser(USER, 1, 10);

      expect(first.data[0].thumbnailUrl).toBe(`cached ${CARD}`);
      expect(first.data[0].previewPageUrls).toEqual([
        `cached ${PAGE_1}`,
        `cached ${PAGE_2}`,
      ]);
      expect(second.data[0]).toEqual(first.data[0]);
      // Cacheable URLs, never a fresh signature per request
      expect(storage.getCacheableUrl).toHaveBeenCalledTimes(6);
    });

    it('keeps a card that is still an old .jpg', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [row({ preview_image_url: OLD_JPG, preview_pages: null })],
        total: 1,
      });

      const { data } = await service.getTemplatesForUser(USER, 1, 10);

      expect(data[0].preview_image_url).toBe(OLD_JPG);
      expect(data[0].thumbnailUrl).toBe(`cached ${OLD_JPG}`);
      expect(data[0].previewPageUrls).toEqual([]);
    });

    it('drops a card key and page keys that are not the template own files', async () => {
      const { service, repository, storage } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [
          row({ preview_image_url: FOREIGN, preview_pages: [FOREIGN, PAGE_2] }),
        ],
        total: 1,
      });

      const { data } = await service.getTemplatesForUser(USER, 1, 10);

      expect(data[0].preview_image_url).toBeNull();
      expect(data[0].thumbnailUrl).toBeUndefined();
      expect(storage.getCacheableUrl.mock.calls).toEqual([[PAGE_2]]);
    });

    it('rejects names the rule does not know', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [
          row({ preview_image_url: url(`${FOLDER}/template-t1-abc12345.png`) }),
          row({
            preview_image_url: url(`${FOLDER}/template-t1-abc12345-p0.webp`),
          }),
          row({ preview_image_url: url(`${FOLDER}/template-t1-.webp`) }),
        ],
        total: 3,
      });

      const { data } = await service.getTemplatesForUser(USER, 1, 10);

      expect(data.map((d) => d.preview_image_url)).toEqual([null, null, null]);
    });

    it('lists the styles and no style variables', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [
          row({
            has_photo_spot: true,
            styleRelations: [
              { style_id: 'ats', style: { id: 'ats', name: 'ATS' } },
              { style_id: 'modern', style: { id: 'modern', name: 'Modern' } },
            ],
          }),
        ],
        total: 1,
      });

      const { data } = await service.getTemplatesForUser(USER, 1, 10);

      expect(data[0].styleIds).toEqual(['ats', 'modern']);
      expect(data[0].styles).toEqual([
        { id: 'ats', name: 'ATS' },
        { id: 'modern', name: 'Modern' },
      ]);
      expect(data[0]).not.toHaveProperty('groups');
      expect(data[0]).not.toHaveProperty('style_variables');
    });

    it('caps a page at 100 and refuses an unknown group', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [],
        total: 250,
      });

      const result = await service.getTemplatesForUser(USER, 2, 5000);

      expect(repository.findTemplatesForUser).toHaveBeenCalledWith(
        USER,
        2,
        100,
        undefined,
        undefined,
        undefined,
        undefined,
        { sort: undefined, photo: undefined },
      );
      expect(result).toMatchObject({ limit: 100, page: 2, totalPages: 3 });
      await expect(
        service.getTemplatesForUser(
          USER,
          1,
          10,
          undefined,
          undefined,
          'Bad Group!',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('passes the sort and the photo filter on, and refuses an unknown sort', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [],
        total: 0,
      });

      await service.getTemplatesForUser(
        USER,
        1,
        10,
        undefined,
        ['a', 'b'],
        'ats',
        'x',
        { sort: 'name_desc', photo: true },
      );

      expect(repository.findTemplatesForUser).toHaveBeenCalledWith(
        USER,
        1,
        10,
        undefined,
        ['a', 'b'],
        'ats',
        'x',
        { sort: 'name_desc', photo: true },
      );
      await expect(
        service.getTemplatesForUser(
          USER,
          1,
          10,
          undefined,
          undefined,
          undefined,
          undefined,
          { sort: 'random' },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getTemplateById', () => {
    it('carries the styles and image URLs', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue({
        ...row(),
        style_variables: { a: 1 },
        styleRelations: [
          { style_id: 'ats', style: { id: 'ats', name: 'ATS' } },
        ],
      });

      const dto = await service.getTemplateById('t1');

      expect(dto.style_variables).toEqual({ a: 1 });
      expect(dto).not.toHaveProperty('groups');
      expect(dto.styles).toEqual([{ id: 'ats', name: 'ATS' }]);
      expect(dto.thumbnailUrl).toBe(`cached ${CARD}`);
      expect(dto.previewPageUrls).toHaveLength(2);
    });
  });

  describe('generateAndUploadThumbnail', () => {
    it('writes a 480 by 679 WebP at a new path with a cache header, saves it over the key it read and deletes the previous file', async () => {
      const { service, prisma, storage, thumbnails } = build();
      prisma.template.findUnique.mockResolvedValue(
        row({ preview_image_url: OLD_JPG }),
      );

      await service.generateAndUploadThumbnail('t1');

      expect(
        (thumbnails.generateThumbnail.mock.calls[0] as unknown[])[3],
      ).toEqual({
        width: 480,
        height: 679,
        format: 'webp',
        quality: 70,
      });
      const [, path, contentType, options] = storage.upload.mock
        .calls[0] as unknown as [
        Buffer,
        string,
        string,
        { cacheControl: string },
      ];
      expect(path).toMatch(
        /^thumbnails\/auth0_user-1\/templates\/template-t1-[0-9a-z]+\.webp$/,
      );
      expect(contentType).toBe('image/webp');
      expect(options).toEqual({ cacheControl: 'private, max-age=3600' });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      // The save is over the previous key (the 3rd bound value)
      expect((prisma.$executeRaw.mock.calls[0] as unknown[])[3]).toBe(OLD_JPG);
      expect(storage.delete.mock.calls).toEqual([
        [`${FOLDER}/template-t1.jpg`],
      ]);
    });

    it('drops its own file and keeps the previous one when another render saved first', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(row());
      prisma.$executeRaw.mockResolvedValue(0);

      await service.generateAndUploadThumbnail('t1');

      const uploaded = storage.upload.mock.calls[0][1];
      expect(storage.delete.mock.calls).toEqual([[uploaded]]);
    });

    it('drops its file when the template was deleted meanwhile', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        row({ preview_image_url: null }),
      );
      prisma.$executeRaw.mockResolvedValue(0);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.generateAndUploadThumbnail('t1');

      expect(storage.delete).toHaveBeenCalledTimes(1);
    });

    it('puts a seed template in the public folder', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        row({ auth0_user_id: null, preview_image_url: null }),
      );

      await service.generateAndUploadThumbnail('t1');

      expect(storage.upload.mock.calls[0][1]).toMatch(
        /^thumbnails\/public\/templates\/template-t1-[0-9a-z]+\.webp$/,
      );
    });
  });

  describe('storePageImages', () => {
    const images = [Buffer.from('1'), Buffer.from('2')];

    it('uploads both pages at one new path each, saves over the keys it read and deletes the previous files', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(row());

      await service.storePageImages('t1', images, [PAGE_1, PAGE_2]);

      const paths = storage.upload.mock.calls.map((call) => call[1]);
      expect(paths[0]).toMatch(/template-t1-([0-9a-z]+)-p1\.webp$/);
      expect(paths[1]).toMatch(/template-t1-([0-9a-z]+)-p2\.webp$/);
      expect(paths[0]).not.toBe(`${FOLDER}/template-t1-abc12345-p1.webp`);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(storage.delete.mock.calls).toEqual([
        [`${FOLDER}/template-t1-abc12345-p1.webp`],
        [`${FOLDER}/template-t1-abc12345-p2.webp`],
      ]);
    });

    it('deletes nothing old on a first generation', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        row({ preview_pages: null }),
      );

      await service.storePageImages('t1', images, null);

      expect(storage.upload).toHaveBeenCalledTimes(2);
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('drops the new files when another render saved first', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(row());
      prisma.$executeRaw.mockResolvedValue(0);

      await service.storePageImages('t1', images, null);

      expect(storage.delete).toHaveBeenCalledTimes(2);
    });

    it('drops the files already uploaded when a later upload fails', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(row());
      storage.upload.mockImplementationOnce((_b: Buffer, path: string) =>
        Promise.resolve({ path, url: url(path) }),
      );
      storage.upload.mockRejectedValueOnce(new Error('second'));

      await expect(service.storePageImages('t1', images, null)).rejects.toThrow(
        'second',
      );

      expect(storage.delete).toHaveBeenCalledTimes(1);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('in a locale', () => {
    const translated = () =>
      row({
        description: 'Clean',
        description_translations: { es: 'Limpio' },
        localized_previews: {
          es: { card: CARD_ES, pages: [PAGE_1_ES, PAGE_2_ES] },
        },
      });

    it('lists the description and the image URLs of the locale', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [translated()],
        total: 1,
      });

      const { data } = await service.getTemplatesForUser(
        USER,
        1,
        10,
        undefined,
        undefined,
        undefined,
        undefined,
        { locale: 'es' },
      );

      expect(data[0].description).toBe('Limpio');
      expect(data[0].thumbnailUrl).toBe(`cached ${CARD_ES}`);
      expect(data[0].previewPageUrls).toEqual([
        `cached ${PAGE_1_ES}`,
        `cached ${PAGE_2_ES}`,
      ]);
    });

    it('lists the English description and images without a locale, and for a locale the template has none in', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [translated()],
        total: 1,
      });

      for (const options of [{}, { locale: 'fr' }, { locale: 'xx' }]) {
        const { data } = await service.getTemplatesForUser(
          USER,
          1,
          10,
          undefined,
          undefined,
          undefined,
          undefined,
          options,
        );
        expect(data[0].description).toBe('Clean');
        expect(data[0].thumbnailUrl).toBe(`cached ${CARD}`);
        expect(data[0].previewPageUrls).toEqual([
          `cached ${PAGE_1}`,
          `cached ${PAGE_2}`,
        ]);
      }
    });

    it('serves the page images of the locale only for a key that is the template own file', async () => {
      const { service, repository } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [
          row({
            localized_previews: { es: { card: FOREIGN, pages: [FOREIGN] } },
          }),
        ],
        total: 1,
      });

      const { data } = await service.getTemplatesForUser(
        USER,
        1,
        10,
        undefined,
        undefined,
        undefined,
        undefined,
        { locale: 'es' },
      );

      expect(data[0].thumbnailUrl).toBeUndefined();
      expect(data[0].previewPageUrls).toEqual([]);
    });

    it('answers the most used templates in the locale', async () => {
      const { service, repository } = build();
      (repository as Record<string, unknown>).findMostUsedTemplates = jest
        .fn()
        .mockResolvedValue([{ template: translated(), cv_count: 3 }]);

      const [item] = await service.getMostUsedTemplates(USER, 6, 'es');
      const [english] = await service.getMostUsedTemplates(USER, 6);

      expect(item).toMatchObject({
        description: 'Limpio',
        thumbnailUrl: `cached ${CARD_ES}`,
        cv_count: 3,
      });
      expect(english.description).toBe('Clean');
      expect(english.thumbnailUrl).toBe(`cached ${CARD}`);
    });

    it('answers one template in the locale', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue({
        ...translated(),
        style_variables: {},
      });

      const dto = await service.getTemplateById('t1', 'es');

      expect(dto.description).toBe('Limpio');
      expect(dto.thumbnailUrl).toBe(`cached ${CARD_ES}`);
    });

    it('draws the card of a locale at a path with the locale, saves it over the locale card it read and deletes that file', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(translated());

      await service.generateAndUploadThumbnail('t1', 'es');

      expect(storage.upload.mock.calls[0][1]).toMatch(
        /^thumbnails\/auth0_user-1\/templates\/template-t1-[0-9a-z]+-es\.webp$/,
      );
      const [, ...values] = prisma.$executeRaw.mock
        .calls[0] as unknown as unknown[];
      expect(values).toEqual(expect.arrayContaining(['es', CARD_ES]));
      // The English card is not the one replaced
      expect(storage.delete.mock.calls).toEqual([
        [`${FOLDER}/template-t1-abc12345-es.webp`],
      ]);
    });

    it('draws English for English and for a locale the site is not in', async () => {
      for (const locale of ['en', 'xx', undefined]) {
        const { service, prisma, storage } = build();
        prisma.template.findUnique.mockResolvedValue(translated());

        await service.generateAndUploadThumbnail('t1', locale);

        expect(storage.upload.mock.calls[0][1]).toMatch(
          /template-t1-[0-9a-z]+\.webp$/,
        );
        expect(storage.delete.mock.calls).toEqual([
          [`${FOLDER}/template-t1-abc12345.webp`],
        ]);
      }
    });

    it('stores the page images of a locale at paths with the locale and deletes the previous ones of that locale', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(translated());

      await service.storePageImages(
        't1',
        [Buffer.from('1'), Buffer.from('2')],
        [PAGE_1_ES, PAGE_2_ES],
        'es',
      );

      const paths = storage.upload.mock.calls.map((call) => call[1]);
      expect(paths[0]).toMatch(/template-t1-[0-9a-z]+-es-p1\.webp$/);
      expect(paths[1]).toMatch(/template-t1-[0-9a-z]+-es-p2\.webp$/);
      expect(storage.delete.mock.calls).toEqual([
        [`${FOLDER}/template-t1-abc12345-es-p1.webp`],
        [`${FOLDER}/template-t1-abc12345-es-p2.webp`],
      ]);
    });

    it('reads the page keys of the locale, or none', async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue(translated());

      await expect(service.readPageImageKeys('t1', 'es')).resolves.toEqual([
        PAGE_1_ES,
        PAGE_2_ES,
      ]);
      await expect(service.readPageImageKeys('t1', 'fr')).resolves.toBeNull();
      await expect(service.readPageImageKeys('t1')).resolves.toEqual([
        PAGE_1,
        PAGE_2,
      ]);
    });
  });

  describe('deleteTemplate', () => {
    it('deletes the card and the page images', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(row());
      (
        service as unknown as { templateRepository: object }
      ).templateRepository = {
        deleteTemplate: jest.fn(() => Promise.resolve()),
      };

      await service.deleteTemplate('t1', USER);

      expect(storage.delete.mock.calls.map((c) => (c as unknown[])[0])).toEqual(
        [
          `${FOLDER}/template-t1-abc12345.webp`,
          `${FOLDER}/template-t1-abc12345-p1.webp`,
          `${FOLDER}/template-t1-abc12345-p2.webp`,
        ],
      );
    });
  });
});
