/**
 * Real-database checks of the public templates section: a private template,
 * a user's template and a template with no card image never appear, and the
 * image route refuses any other file name or template.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   TEMPLATE_GALLERY_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     node --experimental-vm-modules ./node_modules/jest/bin/jest.js \
 *     --testRegex='public-templates\.db-spec\.ts$' --coverage=false --runInBand src/cv/public-templates.db-spec.ts
 *
 * The checks write templates and a user made for the run, deleted at the
 * end. The database may hold the seeded templates too: the checks only look
 * at the rows made here, which are the newest.
 */
import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { PublicTemplatesService } from './public-templates.service';
import { TemplatesService } from './templates.service';

jest.setTimeout(60_000);

const DB_URL = process.env.TEMPLATE_GALLERY_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set TEMPLATE_GALLERY_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const USER = `auth0|public-gallery-${RUN}`;
/** Newer than any seed, so these rows head the list. */
const NEWEST = Date.parse('2099-01-01T00:00:00Z');

describe('Public templates on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;
  const storage = {
    getPathFromUrl: (key: string) => key,
    getCacheableUrl: (key: string) => Promise.resolve(`cached ${key}`),
  };
  const templates = new TemplatesService(
    prisma as unknown as PrismaService,
    {} as never,
    {} as never,
    logger,
    {} as never,
    {} as never,
    storage as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const service = new PublicTemplatesService(
    prisma as unknown as PrismaService,
    templates,
    { get: (_name: string, fallback: string) => fallback } as never,
    storage as never,
  );

  const id = {
    good: randomUUID(),
    onePage: randomUUID(),
    privateSeed: randomUUID(),
    users: randomUUID(),
    noCard: randomUUID(),
  };
  const key = (name: keyof typeof id) => `gal-${RUN}-${name}`;
  const card = (templateId: string, owner: string | null = null) =>
    `thumbnails/${owner ?? 'public'}/templates/template-${templateId}-abcd1234.webp`;
  const page = (templateId: string, n: number) =>
    `thumbnails/public/templates/template-${templateId}-abcd1234-p${n}.webp`;

  const mine = (): string[] => Object.values(id);
  /** The rows made here that the list returned. */
  const listed = async () =>
    (await service.list(24)).data.filter((t) => mine().includes(t.id));

  beforeAll(async () => {
    await prisma.appUser.create({
      data: {
        auth0_user_id: USER,
        email: `public-gallery-${RUN}@example.test`,
      },
    });
    const row = (
      templateId: string,
      name: keyof typeof id,
      extra: Record<string, unknown>,
      offset: number,
    ) => ({
      id: templateId,
      name: `Public ${RUN} ${name}`,
      description: 'A description',
      created_at: new Date(NEWEST - offset * 1000),
      ...extra,
    });
    await prisma.template.createMany({
      data: [
        row(
          id.good,
          'good',
          {
            is_public: true,
            seed_key: key('good'),
            has_photo_spot: true,
            preview_image_url: card(id.good),
            preview_pages: [page(id.good, 1), page(id.good, 2)],
          },
          0,
        ),
        row(
          id.onePage,
          'onePage',
          {
            is_public: true,
            seed_key: key('onePage'),
            preview_image_url: card(id.onePage),
            preview_pages: [page(id.onePage, 1)],
          },
          1,
        ),
        row(
          id.privateSeed,
          'privateSeed',
          {
            is_public: false,
            seed_key: key('privateSeed'),
            preview_image_url: card(id.privateSeed),
            preview_pages: [page(id.privateSeed, 1)],
          },
          2,
        ),
        row(
          id.users,
          'users',
          {
            is_public: true,
            auth0_user_id: USER,
            preview_image_url: card(id.users, USER.replace('|', '_')),
          },
          3,
        ),
        row(
          id.noCard,
          'noCard',
          { is_public: true, seed_key: key('noCard'), preview_image_url: null },
          4,
        ),
      ],
    });
  });

  afterAll(async () => {
    await prisma.template.deleteMany({ where: { id: { in: mine() } } });
    await prisma.appUser.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.$disconnect();
  });

  it('lists public seeds with a card image, and no private, user or card-less template', async () => {
    const found = await listed();

    expect(found.map((t) => t.id)).toEqual([id.good, id.onePage]);
  });

  it('answers the contract fields with stable paths and nothing else', async () => {
    const [good, onePage] = await listed();

    expect(good).toEqual({
      id: id.good,
      key: key('good'),
      name: `Public ${RUN} good`,
      description: 'A description',
      styles: [],
      has_photo_spot: true,
      card: `/features/professional-templates/images/${key('good')}/card.webp`,
      pages: [
        `/features/professional-templates/images/${key('good')}/page-1.webp`,
        `/features/professional-templates/images/${key('good')}/page-2.webp`,
      ],
    });
    expect(onePage.pages).toHaveLength(1);
    const text = JSON.stringify(await service.list(24));
    expect(text).not.toContain('auth0');
    expect(text).not.toContain('thumbnails/');
    expect(text).not.toContain('layout_html');
    expect(text).not.toContain('style_variables');
  });

  it('counts the templates that qualify, not the ones that were returned', async () => {
    const qualifying = await prisma.template.count({
      where: {
        is_public: true,
        seed_key: { not: null },
        preview_image_url: { not: null },
      },
    });

    const one = await service.list(1);

    expect(one.data).toHaveLength(1);
    expect(one.total).toBe(qualifying);
    expect(one.total).toBeGreaterThanOrEqual(2);
  });

  it('skips the offset rows, keeping the total', async () => {
    const first = await service.list(1);
    const second = await service.list(1, 1);

    expect(first.data[0].id).toBe(id.good);
    expect(second.data[0].id).toBe(id.onePage);
    expect(second.total).toBe(first.total);
  });

  it('answers one public seed by its key, and refuses the others', async () => {
    const found = await service.findOne(key('good'));

    expect(found.id).toBe(id.good);
    expect(found.card).toBe(
      `/features/professional-templates/images/${key('good')}/card.webp`,
    );
    for (const name of ['privateSeed', 'noCard', 'users'] as const) {
      await expect(service.findOne(key(name))).rejects.toThrow(
        NotFoundException,
      );
    }
    await expect(service.findOne(id.users)).rejects.toThrow(NotFoundException);
  });

  it('never returns more than 24', async () => {
    expect((await service.list(1000)).data.length).toBeLessThanOrEqual(24);
  });

  it('redirects the card and the pages of a public seed', async () => {
    await expect(service.imageLocation(key('good'), 'card.webp')).resolves.toBe(
      `cached ${card(id.good)}`,
    );
    await expect(
      service.imageLocation(key('good'), 'page-2.webp'),
    ).resolves.toBe(`cached ${page(id.good, 2)}`);
  });

  it.each([
    'card.png',
    'page-3.webp',
    'page-0.webp',
    'index.html',
    '..%2Fcard.webp',
  ])('refuses the file name %s', async (file) => {
    await expect(service.imageLocation(key('good'), file)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('refuses the page a template has not got', async () => {
    await expect(
      service.imageLocation(key('onePage'), 'page-2.webp'),
    ).rejects.toThrow(NotFoundException);
  });

  it.each([
    ['a private template with a seed key', 'privateSeed'],
    ['a template with no card image', 'noCard'],
  ] as const)('refuses the image of %s', async (_label, name) => {
    await expect(service.imageLocation(key(name), 'card.webp')).rejects.toThrow(
      NotFoundException,
    );
  });

  it("refuses a user's template, asked by its id or by a made-up key", async () => {
    await expect(service.imageLocation(id.users, 'card.webp')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.imageLocation(key('users'), 'card.webp'),
    ).rejects.toThrow(NotFoundException);
  });
});
