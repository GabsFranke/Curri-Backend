import { NotFoundException } from '@nestjs/common';
import { PublicTemplatesService } from './public-templates.service';

const PREFIX = '/features/professional-templates/images';
const BUCKET = 'https://storage.googleapis.com/b/';
const CARD = `${BUCKET}thumbnails/public/templates/template-t1-abcd1234.webp`;
const PAGE_1 = `${BUCKET}thumbnails/public/templates/template-t1-abcd1234-p1.webp`;
const PAGE_2 = `${BUCKET}thumbnails/public/templates/template-t1-abcd1234-p2.webp`;

describe('PublicTemplatesService', () => {
  const build = (backendUrl?: string) => {
    const prisma = {
      template: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    };
    const templates = {
      isOwnThumbnailKey: jest.fn((_t: unknown, key: string) =>
        key.includes('/template-t1-'),
      ),
    };
    const config = {
      get: jest.fn((_name: string, fallback: string) => backendUrl ?? fallback),
    };
    const storage = {
      getCacheableUrl: jest.fn((key: string) => Promise.resolve(`url:${key}`)),
    };
    const service = new PublicTemplatesService(
      prisma as never,
      templates as never,
      config as never,
      storage as never,
    );
    return { service, prisma, templates, storage };
  };

  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 't1',
    seed_key: 'modern',
    name: 'Modern',
    description: 'Clean',
    has_photo_spot: true,
    preview_pages: [PAGE_1, PAGE_2],
    styleRelations: [{ style: { name: 'Modern' } }, { style: { name: 'ATS' } }],
    ...overrides,
  });

  describe('list', () => {
    it('answers the safe fields with stable image paths and the total', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([row()]);
      prisma.template.count.mockResolvedValue(40);

      await expect(service.list(5)).resolves.toEqual({
        total: 40,
        data: [
          {
            id: 't1',
            key: 'modern',
            name: 'Modern',
            description: 'Clean',
            styles: ['Modern', 'ATS'],
            has_photo_spot: true,
            card: `${PREFIX}/modern/card.webp`,
            pages: [
              `${PREFIX}/modern/page-1.webp`,
              `${PREFIX}/modern/page-2.webp`,
            ],
          },
        ],
      });
    });

    it('asks only for public seeds with a card image, newest first, and selects no HTML, CSS, variables or owner', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([]);
      prisma.template.count.mockResolvedValue(0);

      await service.list();

      const args = prisma.template.findMany.mock.calls[0][0] as {
        where: unknown;
        take: number;
        orderBy: unknown;
        select: Record<string, unknown>;
      };
      expect(args.where).toEqual({
        is_public: true,
        seed_key: { not: null },
        preview_image_url: { not: null },
      });
      expect(prisma.template.count).toHaveBeenCalledWith({
        where: args.where,
      });
      expect(args.orderBy).toEqual([{ created_at: 'desc' }, { id: 'asc' }]);
      expect(Object.keys(args.select).sort()).toEqual(
        [
          'description',
          'description_translations',
          'has_photo_spot',
          'id',
          'localized_previews',
          'name',
          'preview_pages',
          'seed_key',
          'styleRelations',
        ].sort(),
      );
    });

    it.each([
      [undefined, 24],
      [10, 10],
      [24, 24],
      [500, 24],
      [0, 1],
    ])('limit %s reads %s rows', async (limit, take) => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([]);
      prisma.template.count.mockResolvedValue(0);

      await service.list(limit);

      expect(prisma.template.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take }),
      );
    });

    it.each([
      [undefined, 0],
      [0, 0],
      [24, 24],
      [-5, 0],
    ])('offset %s skips %s rows', async (offset, skip) => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([]);
      prisma.template.count.mockResolvedValue(0);

      await service.list(24, offset);

      expect(prisma.template.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip, take: 24 }),
      );
    });

    it('lists no page paths for a template without page images', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([
        row({ preview_pages: null }),
        row({ id: 't2', seed_key: 'classic', preview_pages: [PAGE_1] }),
      ]);
      prisma.template.count.mockResolvedValue(2);

      const { data } = await service.list();

      expect(data[0].pages).toEqual([]);
      expect(data[1].pages).toEqual([`${PREFIX}/classic/page-1.webp`]);
    });

    it('never carries a signed URL, an owner or a storage key', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([row()]);
      prisma.template.count.mockResolvedValue(1);

      const text = JSON.stringify(await service.list());

      expect(text).not.toContain('storage.googleapis');
      expect(text).not.toContain('auth0');
      expect(text).not.toContain('thumbnails/');
    });
  });

  describe('findOne', () => {
    it('answers the mapped template of a public seed', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(row());

      await expect(service.findOne('modern')).resolves.toEqual({
        id: 't1',
        key: 'modern',
        name: 'Modern',
        description: 'Clean',
        styles: ['Modern', 'ATS'],
        has_photo_spot: true,
        card: `${PREFIX}/modern/card.webp`,
        pages: [`${PREFIX}/modern/page-1.webp`, `${PREFIX}/modern/page-2.webp`],
      });
      expect(prisma.template.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            is_public: true,
            seed_key: 'modern',
            preview_image_url: { not: null },
          },
        }),
      );
    });

    it('selects no HTML, CSS, variables or owner', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(row());

      await service.findOne('modern');

      const args = prisma.template.findFirst.mock.calls[0][0] as {
        select: Record<string, unknown>;
      };
      expect(Object.keys(args.select).sort()).toEqual(
        [
          'description',
          'description_translations',
          'has_photo_spot',
          'id',
          'localized_previews',
          'name',
          'preview_pages',
          'seed_key',
          'styleRelations',
        ].sort(),
      );
    });

    it('throws NotFoundException for an unknown key', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(null);

      await expect(service.findOne('nope')).rejects.toThrow(NotFoundException);
    });

    it.each(['', 'Modern', 'a_b', 'a b', '../x', 'a/b', 'x'.repeat(81)])(
      'throws NotFoundException for the key %j without reading the database',
      async (key) => {
        const { service, prisma } = build();

        await expect(service.findOne(key)).rejects.toThrow(NotFoundException);
        expect(prisma.template.findFirst).not.toHaveBeenCalled();
      },
    );
  });

  describe('imageLocation', () => {
    it.each([
      'secret.html',
      'card.png',
      'page-3.webp',
      'page-0.webp',
      '../card.webp',
      'page-1.webp.html',
    ])('refuses the file %s without reading the database', async (file) => {
      const { service, prisma } = build();

      await expect(service.imageLocation('modern', file)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.template.findFirst).not.toHaveBeenCalled();
    });

    it('redirects the card and each page to the cacheable URL of the stored file', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findFirst.mockResolvedValue({
        id: 't1',
        auth0_user_id: null,
        preview_image_url: CARD,
        preview_pages: [PAGE_1, PAGE_2],
      });

      await expect(service.imageLocation('modern', 'card.webp')).resolves.toBe(
        `url:${CARD}`,
      );
      await expect(
        service.imageLocation('modern', 'page-2.webp'),
      ).resolves.toBe(`url:${PAGE_2}`);
      expect(storage.getCacheableUrl).toHaveBeenCalledTimes(2);
    });

    it('only looks among public seeds with a card image', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(null);

      await expect(service.imageLocation('mine', 'card.webp')).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.template.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            is_public: true,
            seed_key: 'mine',
            preview_image_url: { not: null },
          },
        }),
      );
    });

    it('refuses a page the template has not got', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue({
        id: 't1',
        auth0_user_id: null,
        preview_image_url: CARD,
        preview_pages: null,
      });

      await expect(
        service.imageLocation('modern', 'page-1.webp'),
      ).rejects.toThrow(NotFoundException);
    });

    it('refuses a stored key that is not the template own file', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findFirst.mockResolvedValue({
        id: 't1',
        auth0_user_id: null,
        preview_image_url: `${BUCKET}uploads/someone-elses-passport.webp`,
        preview_pages: [],
      });

      await expect(
        service.imageLocation('modern', 'card.webp'),
      ).rejects.toThrow(NotFoundException);
      expect(storage.getCacheableUrl).not.toHaveBeenCalled();
    });

    it('puts a local /static URL under BACKEND_URL', async () => {
      const { service, prisma, storage } = build('https://api.test/');
      prisma.template.findFirst.mockResolvedValue({
        id: 't1',
        auth0_user_id: null,
        preview_image_url: CARD,
        preview_pages: [],
      });
      storage.getCacheableUrl.mockResolvedValue('/static/card.webp');

      await expect(service.imageLocation('modern', 'card.webp')).resolves.toBe(
        'https://api.test/static/card.webp',
      );
    });
  });
  describe('locales', () => {
    const ES_CARD = `${BUCKET}thumbnails/public/templates/template-t1-abcd1234-es.webp`;
    const ES_PAGE_1 = `${BUCKET}thumbnails/public/templates/template-t1-abcd1234-es-p1.webp`;
    const translated = (extra: Record<string, unknown> = {}) =>
      row({
        description_translations: { es: 'Limpio', fr: '   ' },
        localized_previews: { es: { card: ES_CARD, pages: [ES_PAGE_1] } },
        ...extra,
      });

    it('answers the description and the image paths of the locale', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(translated());

      const template = await service.findOne('modern', 'es');

      expect(template.description).toBe('Limpio');
      expect(template.card).toBe(`${PREFIX}/modern/card.es.webp`);
      expect(template.pages).toEqual([`${PREFIX}/modern/page-1.es.webp`]);
    });

    it('answers English for English, no locale and a language the site is not in', async () => {
      for (const locale of [undefined, 'en', 'xx', 'ES', '__proto__']) {
        const { service, prisma } = build();
        prisma.template.findFirst.mockResolvedValue(translated());

        const template = await service.findOne('modern', locale);

        expect(template.description).toBe('Clean');
        expect(template.card).toBe(`${PREFIX}/modern/card.webp`);
        expect(template.pages).toHaveLength(2);
      }
    });

    it('falls back to the English description and images the locale has none of', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(translated());

      // fr: a blank description, no images
      const template = await service.findOne('modern', 'fr');

      expect(template.description).toBe('Clean');
      expect(template.card).toBe(`${PREFIX}/modern/card.webp`);
      expect(template.pages).toEqual([
        `${PREFIX}/modern/page-1.webp`,
        `${PREFIX}/modern/page-2.webp`,
      ]);
    });

    it('takes the English pages when the locale has a card only, and the other way round', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue(
        translated({ localized_previews: { es: { card: ES_CARD } } }),
      );
      const cardOnly = await service.findOne('modern', 'es');
      expect(cardOnly.card).toBe(`${PREFIX}/modern/card.es.webp`);
      expect(cardOnly.pages[0]).toBe(`${PREFIX}/modern/page-1.webp`);

      prisma.template.findFirst.mockResolvedValue(
        translated({ localized_previews: { es: { pages: [ES_PAGE_1] } } }),
      );
      const pagesOnly = await service.findOne('modern', 'es');
      expect(pagesOnly.card).toBe(`${PREFIX}/modern/card.webp`);
      expect(pagesOnly.pages).toEqual([`${PREFIX}/modern/page-1.es.webp`]);
    });

    it('lists in the locale too', async () => {
      const { service, prisma } = build();
      prisma.template.findMany.mockResolvedValue([translated()]);
      prisma.template.count.mockResolvedValue(1);

      const { data } = await service.list(undefined, undefined, 'es');

      expect(data[0].description).toBe('Limpio');
      expect(data[0].card).toBe(`${PREFIX}/modern/card.es.webp`);
    });

    it('redirects to the locale image', async () => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue({
        id: 't1',
        auth0_user_id: null,
        preview_image_url: CARD,
        preview_pages: [PAGE_1],
        localized_previews: { es: { card: ES_CARD, pages: [ES_PAGE_1] } },
      });

      await expect(
        service.imageLocation('modern', 'card.es.webp'),
      ).resolves.toBe(`url:${ES_CARD}`);
      await expect(
        service.imageLocation('modern', 'page-1.es.webp'),
      ).resolves.toBe(`url:${ES_PAGE_1}`);
      await expect(service.imageLocation('modern', 'card.webp')).resolves.toBe(
        `url:${CARD}`,
      );
    });

    it.each([
      'page-2.es.webp', // the locale has one page only
      'card.fr.webp', // no French images
      'card.en.webp', // English is the plain name
      'card.xx.webp', // not a site language
      'card.es.png',
      'page-3.es.webp',
    ])('throws NotFoundException for %s', async (file) => {
      const { service, prisma } = build();
      prisma.template.findFirst.mockResolvedValue({
        id: 't1',
        auth0_user_id: null,
        preview_image_url: CARD,
        preview_pages: [PAGE_1, PAGE_2],
        localized_previews: { es: { card: ES_CARD, pages: [ES_PAGE_1] } },
      });

      await expect(service.imageLocation('modern', file)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
