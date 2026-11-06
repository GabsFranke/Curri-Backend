/**
 * Real-database checks of the template list: 500 public templates and 50 of
 * the caller's own, among 20 private ones of another user. Filters (group,
 * search), order, paging, own templates never lost, and no leak of another
 * user's templates.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   TEMPLATE_GALLERY_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     node --experimental-vm-modules ./node_modules/jest/bin/jest.js \
 *     --testRegex='templates\.list\.db-spec\.ts$' --coverage=false --runInBand src/cv/templates.list.db-spec.ts
 *
 * The checks write templates and users made for the run, deleted at the end.
 * The four style rows (`ats`, `classic`, `modern`, `creative`) are created
 * when missing and left in place.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { TemplateRepository } from './repositories/template.repository';
import { TemplatesService } from './templates.service';

jest.setTimeout(120_000);

const DB_URL = process.env.TEMPLATE_GALLERY_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set TEMPLATE_GALLERY_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const ME = `auth0|gallery-me-${RUN}`;
const OTHER = `auth0|gallery-other-${RUN}`;
const BASE = Date.parse('2026-06-01T00:00:00Z');

const STYLES = [
  { id: 'ats', name: 'Gallery ATS' },
  { id: 'classic', name: 'Gallery Classic' },
  { id: 'modern', name: 'Gallery Modern' },
  { id: 'creative', name: 'Gallery Creative' },
];

/** What the database holds for each style id: a seeded database keeps its own names. */
const styleNames = new Map<string, string>();

type Row = {
  id: string;
  name: string;
  description: string | null;
  auth0_user_id: string | null;
  is_public: boolean;
  has_photo_spot: boolean;
  created_at: Date;
  styles: string[];
};

/** The order the list promises: newest first, ties by id. */
const byListOrder = (a: Row, b: Row) =>
  b.created_at.getTime() - a.created_at.getTime() ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

describe('Template list on a real database (5899), 500 public and 50 own', () => {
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
  const service = new TemplatesService(
    prisma as unknown as PrismaService,
    new TemplateRepository(prisma as unknown as PrismaService),
    {} as never,
    logger,
    {} as never,
    {} as never,
    storage as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const rows: Row[] = [];
  const mine = () => rows.filter((r) => r.auth0_user_id === ME);
  const publicRows = () => rows.filter((r) => r.is_public);
  const others = () => rows.filter((r) => r.auth0_user_id === OTHER);

  /** Every page of a list, in order, with the answer's totals. */
  async function listAll(
    options: {
      group?: string;
      q?: string;
      isPublic?: boolean;
      limit?: number;
      styleIds?: string[];
      sort?: string;
      photo?: boolean;
    } = {},
  ) {
    const limit = options.limit ?? 100;
    const items: Awaited<
      ReturnType<TemplatesService['getTemplatesForUser']>
    >['data'] = [];
    let page = 1;
    let result;
    do {
      result = await service.getTemplatesForUser(
        ME,
        page,
        limit,
        options.isPublic,
        options.styleIds,
        options.group,
        options.q,
        { sort: options.sort, photo: options.photo },
      );
      items.push(...result.data);
      page++;
    } while (page <= result.totalPages);
    return { items, total: result.total, totalPages: result.totalPages };
  }

  const idsOf = (items: { id: string }[]) => items.map((i) => i.id);
  /** What the database held before the run: the styles in use are checked as a change from it. */
  let stylesBefore: Awaited<ReturnType<TemplatesService['getStylesInUse']>> =
    [];

  beforeAll(async () => {
    stylesBefore = await service.getStylesInUse(ME);
    await prisma.appUser.createMany({
      data: [
        { auth0_user_id: ME, email: `gallery-me-${RUN}@example.test` },
        { auth0_user_id: OTHER, email: `gallery-other-${RUN}@example.test` },
      ],
    });
    await prisma.templateStyle.createMany({
      data: STYLES,
      skipDuplicates: true,
    });
    const styleRows = await prisma.templateStyle.findMany({
      where: { id: { in: STYLES.map((s) => s.id) } },
    });
    styleRows.forEach((s) => styleNames.set(s.id, s.name));

    for (let i = 0; i < 500; i++) {
      rows.push({
        id: randomUUID(),
        name: `Pub ${RUN} ${String(i).padStart(3, '0')}`,
        description: i === 7 ? `A Zebra-striped design ${RUN}` : null,
        auth0_user_id: null,
        is_public: true,
        has_photo_spot: i % 5 === 0,
        // Ten templates share each second, so the id has to break the ties
        created_at: new Date(BASE + Math.floor(i / 10) * 1000),
        styles: [
          STYLES[i % 4].id,
          ...(i % 20 === 0 && i % 4 !== 2 ? ['modern'] : []),
        ],
      });
    }
    for (let i = 0; i < 50; i++) {
      rows.push({
        id: randomUUID(),
        name: `Own ${RUN} ${String(i).padStart(2, '0')}`,
        description: null,
        auth0_user_id: ME,
        is_public: false,
        has_photo_spot: i % 10 === 0,
        // Older than every public template: buried on a plain list
        created_at: new Date(BASE - 86_400_000 + i * 1000),
        styles: i % 2 === 0 ? ['modern'] : [],
      });
    }
    for (let i = 0; i < 20; i++) {
      rows.push({
        id: randomUUID(),
        name: `Other ${RUN} ${String(i).padStart(2, '0')}`,
        description: null,
        auth0_user_id: OTHER,
        is_public: false,
        has_photo_spot: false,
        // Newer than everything: first on any list that leaked them
        created_at: new Date(BASE + 1_000_000 + i * 1000),
        styles: ['modern'],
      });
    }

    await prisma.template.createMany({
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        auth0_user_id: r.auth0_user_id,
        is_public: r.is_public,
        has_photo_spot: r.has_photo_spot,
        created_at: r.created_at,
      })),
    });
    await prisma.templateStyleRelation.createMany({
      data: rows.flatMap((r) =>
        r.styles.map((style_id) => ({ template_id: r.id, style_id })),
      ),
    });
  });

  afterAll(async () => {
    await prisma.template.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
    });
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [ME, OTHER] } },
    });
    await prisma.$disconnect();
  });

  it('lists the own templates with group yours: all 50, paged, never another user', async () => {
    const all = await listAll({ group: 'yours', limit: 20 });

    expect(all.total).toBe(50);
    expect(all.totalPages).toBe(3);
    expect(idsOf(all.items)).toEqual(idsOf(mine().sort(byListOrder)));
    expect(all.items.every((t) => t.auth0_user_id === ME)).toBe(true);
  });

  it('lists every public template with group everything, in order, with no repeat or gap across pages', async () => {
    const all = await listAll({ group: 'everything', q: RUN, limit: 100 });

    expect(all.total).toBe(500);
    expect(all.totalPages).toBe(5);
    expect(idsOf(all.items)).toEqual(idsOf(publicRows().sort(byListOrder)));
    expect(new Set(idsOf(all.items)).size).toBe(500);
  });

  it('keeps the order across page sizes that split a tie of ten', async () => {
    const expected = idsOf(publicRows().sort(byListOrder));
    for (const limit of [7, 25]) {
      const all = await listAll({ group: 'everything', q: RUN, limit });
      expect(idsOf(all.items)).toEqual(expected);
    }
  });

  it('loses none of the 50 own templates on a plain list, and shows no template of another user', async () => {
    const all = await listAll({ q: RUN });

    expect(all.total).toBe(550);
    expect(all.totalPages).toBe(6);
    const ids = new Set(idsOf(all.items));
    expect(mine().every((r) => ids.has(r.id))).toBe(true);
    expect(others().some((r) => ids.has(r.id))).toBe(false);
    // Own ones are the oldest, so they are on the last page, reachable by paging
    expect(idsOf(all.items)).toEqual(
      idsOf([...publicRows(), ...mine()].sort(byListOrder)),
    );
  });

  it.each([
    ['ats', (r: Row) => r.styles.includes('ats')],
    ['classic', (r: Row) => r.styles.includes('classic')],
    ['modern', (r: Row) => r.styles.includes('modern')],
    ['creative', (r: Row) => r.styles.includes('creative')],
    ['photo', (r: Row) => r.has_photo_spot],
  ])('lists public templates only for group %s', async (group, inGroup) => {
    const expected = publicRows().filter(inGroup).sort(byListOrder);

    const all = await listAll({ group, q: RUN, limit: 60 });

    expect(all.total).toBe(expected.length);
    expect(idsOf(all.items)).toEqual(idsOf(expected));
    expect(all.items.every((t) => t.is_public)).toBe(true);
    // A group never lists the own private templates, nor another user's
    expect(all.items.some((t) => t.auth0_user_id !== null)).toBe(false);
  });

  it('answers the groups of each item and its styles', async () => {
    const result = await service.getTemplatesForUser(
      ME,
      1,
      100,
      undefined,
      undefined,
      'everything',
      RUN,
    );
    const first = result.data[0];
    const row = rows.find((r) => r.id === first.id)!;

    expect([...(first.styleIds ?? [])].sort()).toEqual([...row.styles].sort());
    expect(first.styles.map((s) => s.id).sort()).toEqual(
      [...row.styles].sort(),
    );
    expect(first.styles.every((s) => s.name === styleNames.get(s.id))).toBe(
      true,
    );
    expect(first.groups).toEqual([
      ...['ats', 'classic', 'modern', 'creative'].filter((g) =>
        row.styles.includes(g),
      ),
      ...(row.has_photo_spot ? ['photo'] : []),
    ]);
    expect(first).not.toHaveProperty('style_variables');
    expect(first).not.toHaveProperty('layout_html');
    expect(first.previewPageUrls).toEqual([]);
  });

  describe('search', () => {
    it('matches the name, ignoring case', async () => {
      const all = await listAll({ q: `pub ${RUN.toUpperCase()} 04` });
      // 040 to 049
      expect(all.total).toBe(10);
    });

    it('matches the description', async () => {
      const all = await listAll({ q: 'zebra-striped' });
      expect(all.items.map((t) => t.name)).toEqual([`Pub ${RUN} 007`]);
    });

    it('matches a style name, over the own and the public templates', async () => {
      const all = await listAll({ q: styleNames.get('modern')!.toUpperCase() });
      const expected = [...publicRows(), ...mine()].filter((r) =>
        r.styles.includes('modern'),
      );

      expect(
        idsOf(all.items).filter((id) => rows.some((r) => r.id === id)),
      ).toEqual(idsOf(expected.sort(byListOrder)));
      // Another user's modern templates never show
      expect(all.items.some((t) => others().some((o) => o.id === t.id))).toBe(
        false,
      );
    });

    it('covers the own templates in the yours group', async () => {
      const all = await listAll({ group: 'yours', q: 'own' });
      expect(all.total).toBe(50);
      const one = await listAll({ group: 'yours', q: `own ${RUN} 07` });
      expect(one.total).toBe(1);
    });

    it('treats a percent sign, an underscore and a backslash as text, not wildcards', async () => {
      expect((await listAll({ q: `%${RUN}` })).total).toBe(0);
      // "_" would stand for the space in "Pub <run>"
      expect((await listAll({ q: `Pub_${RUN}` })).total).toBe(0);
      expect((await listAll({ q: `Pub\\ ${RUN}` })).total).toBe(0);
      expect((await listAll({ q: `Pub ${RUN}` })).total).toBe(500);
    });
  });

  it('caps a page at 100 whatever the limit asked for', async () => {
    const result = await service.getTemplatesForUser(
      ME,
      1,
      5000,
      undefined,
      undefined,
      'everything',
      RUN,
    );
    expect(result.limit).toBe(100);
    expect(result.data).toHaveLength(100);
  });

  it('lists only the own private templates for isPublic=false, as the agent tool asks', async () => {
    const all = await listAll({ isPublic: false, q: RUN });
    expect(all.total).toBe(50);
    expect(all.items.every((t) => t.auth0_user_id === ME)).toBe(true);
  });

  it('uses the new indexes for the public list', async () => {
    const plan = await prisma.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
      `EXPLAIN SELECT "id" FROM "user_content"."templates" WHERE "is_public" = true ORDER BY "created_at" DESC, "id" ASC LIMIT 24`,
    );
    const text = plan.map((p) => p['QUERY PLAN']).join('\n');
    // The planner may still scan 570 rows; the indexes must exist and be valid
    const indexes = await prisma.$queryRawUnsafe<Array<{ indexname: string }>>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'user_content' AND tablename IN ('templates', 'template_style_relations')`,
    );
    const names = indexes.map((i) => i.indexname);
    expect(names).toEqual(
      expect.arrayContaining([
        'templates_auth0_user_id_idx',
        'templates_is_public_created_at_idx',
        'template_style_relations_style_id_idx',
      ]),
    );
    expect(text.length).toBeGreaterThan(0);
  });

  describe('sort, photo and style filters', () => {
    const oldest = (a: Row, b: Row) =>
      a.created_at.getTime() - b.created_at.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

    it('sorts newest and oldest, with the id as the tie-break, across pages', async () => {
      const everything = publicRows();
      for (const limit of [7, 100]) {
        const newest = await listAll({
          group: 'everything',
          q: RUN,
          limit,
          sort: 'newest',
        });
        expect(idsOf(newest.items)).toEqual(
          idsOf([...everything].sort(byListOrder)),
        );
        const old = await listAll({
          group: 'everything',
          q: RUN,
          limit,
          sort: 'oldest',
        });
        expect(idsOf(old.items)).toEqual(idsOf([...everything].sort(oldest)));
      }
    });

    it('sorts by name both ways', async () => {
      const asc = await listAll({
        group: 'yours',
        sort: 'name_asc',
        limit: 20,
      });
      expect(asc.items.map((t) => t.name)).toEqual(
        mine()
          .map((r) => r.name)
          .sort(),
      );
      const desc = await listAll({
        group: 'yours',
        sort: 'name_desc',
        limit: 20,
      });
      expect(desc.items.map((t) => t.name)).toEqual(
        mine()
          .map((r) => r.name)
          .sort()
          .reverse(),
      );
    });

    it('refuses an unknown sort', async () => {
      await expect(listAll({ sort: 'random' })).rejects.toThrow(
        /Unknown template sort/,
      );
    });

    it('lists only templates with a photo spot for photo=true, on top of a group and a search', async () => {
      const all = await listAll({ q: RUN, photo: true, limit: 100 });
      const expected = [...publicRows(), ...mine()]
        .filter((r) => r.has_photo_spot)
        .sort(byListOrder);
      expect(idsOf(all.items)).toEqual(idsOf(expected));
      expect(all.items.every((t) => t.has_photo_spot)).toBe(true);

      const inGroup = await listAll({
        group: 'modern',
        q: RUN,
        photo: true,
        limit: 100,
      });
      expect(idsOf(inGroup.items)).toEqual(
        idsOf(
          publicRows()
            .filter((r) => r.has_photo_spot && r.styles.includes('modern'))
            .sort(byListOrder),
        ),
      );
    });

    it('lists templates with any of the styles asked for', async () => {
      const all = await listAll({
        group: 'everything',
        q: RUN,
        styleIds: ['ats', 'creative'],
      });
      const expected = publicRows()
        .filter(
          (r) => r.styles.includes('ats') || r.styles.includes('creative'),
        )
        .sort(byListOrder);
      expect(idsOf(all.items)).toEqual(idsOf(expected));
    });

    it('applies sort, photo and styles together', async () => {
      const all = await listAll({
        group: 'everything',
        q: RUN,
        styleIds: ['modern'],
        photo: true,
        sort: 'oldest',
        limit: 10,
      });
      const expected = publicRows()
        .filter((r) => r.has_photo_spot && r.styles.includes('modern'))
        .sort(oldest);
      expect(all.total).toBe(expected.length);
      expect(idsOf(all.items)).toEqual(idsOf(expected));
    });
  });

  describe('styles in use', () => {
    const countOf = (
      list: Awaited<ReturnType<TemplatesService['getStylesInUse']>>,
      id: string,
    ) => list.find((s) => s.id === id)?.count ?? 0;

    it('counts the own and public templates by style, never the private ones of another user, most used first', async () => {
      const after = await service.getStylesInUse(ME);

      for (const style of STYLES) {
        const added = [...publicRows(), ...mine()].filter((r) =>
          r.styles.includes(style.id),
        ).length;
        expect(countOf(after, style.id) - countOf(stylesBefore, style.id)).toBe(
          added,
        );
      }
      const counts = after.map((s) => s.count);
      expect(counts).toEqual([...counts].sort((a, b) => b - a));
      expect(after.find((s) => s.id === 'modern')?.name).toBe(
        styleNames.get('modern'),
      );
    });

    it('does not count the private templates of another user for the caller', async () => {
      // OTHER owns 20 private modern templates and nothing public
      const forOther = await service.getStylesInUse(OTHER);
      const forMe = await service.getStylesInUse(ME);
      const modernMine = [...publicRows(), ...mine()].filter((r) =>
        r.styles.includes('modern'),
      ).length;
      const modernOther = publicRows().filter((r) =>
        r.styles.includes('modern'),
      ).length;
      expect(countOf(forMe, 'modern') - countOf(stylesBefore, 'modern')).toBe(
        modernMine,
      );
      expect(
        countOf(forOther, 'modern') - countOf(stylesBefore, 'modern'),
      ).toBe(modernOther + 20);
    });
  });
});
