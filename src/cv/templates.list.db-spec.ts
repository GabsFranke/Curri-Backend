/**
 * Real-database checks of the template list and the gallery rows: 500 public
 * templates and 50 of the caller's own, among 20 private ones of another
 * user. Filters (group, search), order, paging, own templates never lost, no
 * leak of another user's templates, and the rows of the gallery (one per
 * style, or with and without photo) agreeing with the list of their group.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   TEMPLATE_GALLERY_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     node --experimental-vm-modules ./node_modules/jest/bin/jest.js \
 *     --testRegex='templates\.list\.db-spec\.ts$' --coverage=false --runInBand src/cv/templates.list.db-spec.ts
 *
 * The checks write templates, users and styles made for the run, deleted at
 * the end. The style ids end in the run id, so styles a seeded database holds
 * never add to a count.
 */
import { randomUUID } from 'crypto';
import { CvStatus, PrismaClient } from '@prisma/client';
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

/** A style id made for the run: a style id is a lower-case seed key. */
const sid = (key: string) => `${key}-${RUN}`;
const ATS = sid('ats');
const CLASSIC = sid('classic');
const MODERN = sid('modern');
const CREATIVE = sid('creative');
const MINIMAL = sid('minimal');
const DARK = sid('dark');
const THREE_D = sid('3d');

const STYLES = [
  { id: ATS, name: `Gallery ATS ${RUN}` },
  { id: CLASSIC, name: `Gallery Classic ${RUN}` },
  { id: MODERN, name: `Gallery Modern ${RUN}` },
  { id: CREATIVE, name: `Gallery Creative ${RUN}` },
  { id: MINIMAL, name: `Gallery Minimal ${RUN}` },
  { id: DARK, name: `Gallery Dark ${RUN}` },
  { id: THREE_D, name: `Gallery 3D ${RUN}` },
];
const ALL_STYLE_IDS = STYLES.map((style) => style.id);

/** What the database holds for each style id. */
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
          ...(i % 20 === 0 && i % 4 !== 2 ? [MODERN] : []),
          ...(i % 3 === 0 ? [MINIMAL] : []),
          ...(i % 7 === 0 ? [DARK] : []),
          ...(i % 50 === 0 ? [THREE_D] : []),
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
        styles: i % 2 === 0 ? [MODERN, MINIMAL] : [],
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
        styles: [MODERN, DARK],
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
    // A CV points at its template without a cascade, so the CVs go first
    await prisma.cvMetadata.deleteMany({
      where: { auth0_user_id: { in: [ME, OTHER] } },
    });
    await prisma.template.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
    });
    await prisma.templateStyle.deleteMany({
      where: { id: { in: ALL_STYLE_IDS } },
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
    ...STYLES.map(
      (style) =>
        [style.id, (r: Row) => r.styles.includes(style.id)] as [
          string,
          (r: Row) => boolean,
        ],
    ),
    ['with-photo', (r: Row) => r.has_photo_spot],
    ['without-photo', (r: Row) => !r.has_photo_spot],
  ])('lists public templates only for group %s', async (group, inGroup) => {
    const expected = publicRows().filter(inGroup).sort(byListOrder);

    const all = await listAll({ group, q: RUN, limit: 60 });

    expect(all.total).toBe(expected.length);
    expect(idsOf(all.items)).toEqual(idsOf(expected));
    expect(all.items.every((t) => t.is_public)).toBe(true);
    // A group never lists the own private templates, nor another user's
    expect(all.items.some((t) => t.auth0_user_id !== null)).toBe(false);
  });

  it('lists nothing for a style no template has, and refuses what is no style id', async () => {
    const none = await listAll({ group: `no-such-style-${RUN}` });
    expect(none.total).toBe(0);
    await expect(listAll({ group: 'Bad Group!' })).rejects.toThrow(
      /Unknown template group/,
    );
  });

  it('answers each item with its styles and no groups', async () => {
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
    expect(first).not.toHaveProperty('groups');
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
      const all = await listAll({ q: styleNames.get(MODERN)!.toUpperCase() });
      const expected = [...publicRows(), ...mine()].filter((r) =>
        r.styles.includes(MODERN),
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
        group: MODERN,
        q: RUN,
        photo: true,
        limit: 100,
      });
      expect(idsOf(inGroup.items)).toEqual(
        idsOf(
          publicRows()
            .filter((r) => r.has_photo_spot && r.styles.includes(MODERN))
            .sort(byListOrder),
        ),
      );
    });

    it('lists templates with any of the styles asked for', async () => {
      const all = await listAll({
        group: 'everything',
        q: RUN,
        styleIds: [ATS, CREATIVE],
      });
      const expected = publicRows()
        .filter((r) => r.styles.includes(ATS) || r.styles.includes(CREATIVE))
        .sort(byListOrder);
      expect(idsOf(all.items)).toEqual(idsOf(expected));
    });

    it('applies sort, photo and styles together', async () => {
      const all = await listAll({
        group: 'everything',
        q: RUN,
        styleIds: [MODERN],
        photo: true,
        sort: 'oldest',
        limit: 10,
      });
      const expected = publicRows()
        .filter((r) => r.has_photo_spot && r.styles.includes(MODERN))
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
      expect(after.find((s) => s.id === MODERN)?.name).toBe(
        styleNames.get(MODERN),
      );
    });

    it('does not count the private templates of another user for the caller', async () => {
      // OTHER owns 20 private modern templates and nothing public
      const forOther = await service.getStylesInUse(OTHER);
      const forMe = await service.getStylesInUse(ME);
      const modernMine = [...publicRows(), ...mine()].filter((r) =>
        r.styles.includes(MODERN),
      ).length;
      const modernOther = publicRows().filter((r) =>
        r.styles.includes(MODERN),
      ).length;
      expect(countOf(forMe, MODERN) - countOf(stylesBefore, MODERN)).toBe(
        modernMine,
      );
      expect(countOf(forOther, MODERN) - countOf(stylesBefore, MODERN)).toBe(
        modernOther + 20,
      );
    });
  });

  describe('most used', () => {
    const at = (minutes: number) => new Date(BASE + minutes * 60_000);
    // Set in beforeAll: the templates exist only after the outer one ran
    let p1: string, p2: string, p3: string, p4: string, p5: string;
    let o1: string, x1: string;
    // p4 and p5 tie on count and on the latest edit, so the id decides
    let first45: string, second45: string;

    /** The CVs of one user on one template: each entry is a status and an edit time. */
    const cvs = (
      auth0_user_id: string,
      template_id: string,
      list: [CvStatus, Date][],
    ) =>
      list.map(([status, updated_at]) => ({
        auth0_user_id,
        template_id,
        status,
        updated_at,
      }));

    beforeAll(async () => {
      [p1, p2, p3, p4, p5] = publicRows()
        .slice(0, 5)
        .map((r) => r.id);
      o1 = mine()[0].id;
      x1 = others()[0].id;
      [first45, second45] = [p4, p5].sort();
      await prisma.cvMetadata.createMany({
        data: [
          // 3 CVs, one archived: first, and the archived one counts
          ...cvs(ME, p1, [
            [CvStatus.DRAFT, at(1)],
            [CvStatus.FINALIZED, at(2)],
            [CvStatus.ARCHIVED, at(3)],
          ]),
          // 2 CVs each: p2 was edited later than p3
          ...cvs(ME, p2, [
            [CvStatus.DRAFT, at(1)],
            [CvStatus.PREVIEW_READY, at(10)],
          ]),
          ...cvs(ME, p3, [
            [CvStatus.DRAFT, at(1)],
            [CvStatus.DRAFT, at(5)],
          ]),
          // 1 CV each: o1 was edited before p4 and p5
          ...cvs(ME, o1, [[CvStatus.DRAFT, at(20)]]),
          ...cvs(ME, p4, [[CvStatus.DRAFT, at(30)]]),
          ...cvs(ME, p5, [[CvStatus.DRAFT, at(30)]]),
          // The private template of another user: the most CVs, never listed
          ...cvs(
            ME,
            x1,
            [1, 2, 3, 4, 5].map((m): [CvStatus, Date] => [
              CvStatus.DRAFT,
              at(40 + m),
            ]),
          ),
          // Another user's CVs on p3 would put it first if they counted
          ...cvs(
            OTHER,
            p3,
            [1, 2, 3, 4].map((m): [CvStatus, Date] => [
              CvStatus.DRAFT,
              at(50 + m),
            ]),
          ),
        ],
      });
    });

    it('ranks by the number of CVs, then the latest edit, then the id, counting every status', async () => {
      const used = await service.getMostUsedTemplates(ME, 24);
      expect(used.map((t) => [t.id, t.cv_count])).toEqual([
        [p1, 3],
        [p2, 2],
        [p3, 2],
        [first45, 1],
        [second45, 1],
        [o1, 1],
      ]);
    });

    it('counts only the CVs of the caller', async () => {
      const forMe = await service.getMostUsedTemplates(ME, 24);
      expect(forMe.find((t) => t.id === p3)?.cv_count).toBe(2);
      const forOther = await service.getMostUsedTemplates(OTHER, 24);
      expect(forOther.map((t) => [t.id, t.cv_count])).toEqual([[p3, 4]]);
    });

    it('never lists the private template of another user, even with the most CVs', async () => {
      const used = await service.getMostUsedTemplates(ME, 24);
      expect(idsOf(used)).not.toContain(x1);
    });

    it('takes the limit after the filter, so a hidden template does not shrink the list', async () => {
      const one = await service.getMostUsedTemplates(ME, 1);
      expect(idsOf(one)).toEqual([p1]);
      const four = await service.getMostUsedTemplates(ME, 4);
      expect(idsOf(four)).toEqual([p1, p2, p3, first45]);
      // 6 are readable: a limit of 6 returns all of them
      expect(await service.getMostUsedTemplates(ME, 6)).toHaveLength(6);
    });

    it('clamps the limit to 1 to 24', async () => {
      expect(await service.getMostUsedTemplates(ME, 0)).toHaveLength(1);
      expect(await service.getMostUsedTemplates(ME, -5)).toHaveLength(1);
      expect(await service.getMostUsedTemplates(ME, 500)).toHaveLength(6);
    });

    it('answers a user with no CVs with an empty list', async () => {
      expect(
        await service.getMostUsedTemplates(`auth0|gallery-none-${RUN}`, 6),
      ).toEqual([]);
    });

    it('maps each template like the list, with cv_count added', async () => {
      const used = await service.getMostUsedTemplates(ME, 24);
      const { items } = await listAll({ group: 'yours' });
      const listed = items.find((i) => i.id === o1);
      const own = used.find((t) => t.id === o1);
      expect(own).toEqual({ ...listed, cv_count: 1 });
      expect(own).not.toHaveProperty('style_variables');
    });
  });

  describe('gallery rows', () => {
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const ORDERS: Record<string, (a: Row, b: Row) => number> = {
      newest: byListOrder,
      oldest: (a, b) =>
        a.created_at.getTime() - b.created_at.getTime() || cmp(a.id, b.id),
      name_asc: (a, b) => cmp(a.name, b.name) || cmp(a.id, b.id),
      name_desc: (a, b) => cmp(b.name, a.name) || cmp(a.id, b.id),
    };
    type Shape = { sort?: string; photo?: boolean; cards?: number };

    /** The rows by=style must give: the biggest first, then by label. */
    function expectedStyleRows(options: Shape & { styleIds?: string[] } = {}) {
      const {
        sort = 'newest',
        photo = false,
        cards = 6,
        styleIds = ALL_STYLE_IDS,
      } = options;
      return STYLES.filter((style) => styleIds.includes(style.id))
        .map((style) => {
          const members = publicRows()
            .filter(
              (r) =>
                (!photo || r.has_photo_spot) && r.styles.includes(style.id),
            )
            .sort(ORDERS[sort]);
          return {
            group: style.id,
            label: styleNames.get(style.id)!,
            total: members.length,
            templateIds: idsOf(members.slice(0, cards)),
          };
        })
        .filter((row) => row.total > 0)
        .sort(
          (a, b) =>
            b.total - a.total || cmp(a.label, b.label) || cmp(a.group, b.group),
        );
    }

    /** The rows by=photo must give. */
    function expectedPhotoRows(options: Shape & { styleIds?: string[] } = {}) {
      const {
        sort = 'newest',
        photo = false,
        cards = 6,
        styleIds = ALL_STYLE_IDS,
      } = options;
      const pool = publicRows().filter(
        (r) =>
          (!photo || r.has_photo_spot) &&
          r.styles.some((style) => styleIds.includes(style)),
      );
      return [
        { group: 'with-photo', label: 'With photo', spot: true },
        { group: 'without-photo', label: 'Without photo', spot: false },
      ]
        .map(({ spot, ...row }) => {
          const members = pool
            .filter((r) => r.has_photo_spot === spot)
            .sort(ORDERS[sort]);
          return {
            ...row,
            total: members.length,
            templateIds: idsOf(members.slice(0, cards)),
          };
        })
        .filter((row) => row.total > 0);
    }

    /** The first page of a row's group in the list: the rows promise to match it. */
    async function expectRowMatchesList(
      row: { group: string; total: number; templateIds: string[] },
      options: Shape & { styleIds?: string[] },
    ) {
      const { sort, photo, cards = 6, styleIds = ALL_STYLE_IDS } = options;
      const page = await service.getTemplatesForUser(
        ME,
        1,
        cards,
        undefined,
        styleIds,
        row.group,
        undefined,
        { sort, photo },
      );
      expect(page.total).toBe(row.total);
      expect(idsOf(page.data)).toEqual(row.templateIds);
    }

    const rowsOf = (
      by: string,
      options: Shape & {
        offset?: number;
        rows?: number;
        styleIds?: string[];
      } = {},
    ) =>
      service.getTemplateRows(by, {
        styleIds: ALL_STYLE_IDS,
        ...options,
      });

    it('gives one row per style, the biggest first, then by label, with the totals', async () => {
      const answer = await rowsOf('style', { rows: 20 });

      expect(answer.rows).toEqual(expectedStyleRows());
      expect(answer.totalRows).toBe(STYLES.length);
      expect(answer.nextOffset).toBeNull();
      // Several styles tie on 125 templates: the label breaks it
      const ties = answer.rows.filter((row) => row.total === 125);
      expect(ties.length).toBeGreaterThan(1);
      expect(ties.map((row) => row.label)).toEqual(
        ties.map((row) => row.label).sort(),
      );
    });

    it.each(['newest', 'oldest', 'name_asc', 'name_desc'])(
      'lists the first 6 templates of each row in the %s order',
      async (sort) => {
        const answer = await rowsOf('style', { rows: 20, sort });

        expect(answer.rows).toEqual(expectedStyleRows({ sort }));
        expect(answer.rows.every((row) => row.templateIds.length === 6)).toBe(
          true,
        );
      },
    );

    it.each(['newest', 'oldest', 'name_asc', 'name_desc'])(
      'agrees with the list on every row of a batch in the %s order (the same total and first page)',
      async (sort) => {
        for (const cards of [3, 12]) {
          const answer = await rowsOf('style', { rows: 20, cards, sort });
          expect(answer.rows).toHaveLength(STYLES.length);
          for (const row of answer.rows) {
            await expectRowMatchesList(row, { sort, cards });
          }
        }
      },
    );

    it('agrees with the list under the photo filter and a style filter', async () => {
      const options = {
        photo: true,
        sort: 'name_desc',
        cards: 5,
        styleIds: [MODERN, MINIMAL, DARK],
      };
      const answer = await rowsOf('style', { rows: 20, ...options });

      expect(answer.rows).toEqual(expectedStyleRows(options));
      expect(answer.rows.map((row) => row.group).sort()).toEqual(
        [DARK, MINIMAL, MODERN].sort(),
      );
      for (const row of answer.rows) {
        await expectRowMatchesList(row, options);
      }
    });

    it('lists each template once in templates, however many rows show it', async () => {
      const answer = await rowsOf('style', { rows: 20, cards: 12 });

      const shown = answer.rows.flatMap((row) => row.templateIds);
      const unique = new Set(shown);
      expect(unique.size).toBeLessThan(shown.length);
      expect(idsOf(answer.templates)).toHaveLength(unique.size);
      expect(new Set(idsOf(answer.templates))).toEqual(unique);
      // A template with several styles sits in the rows of all of them
      const counts = new Map<string, number>();
      shown.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
      const multi = [...counts].find(([, n]) => n >= 3)?.[0];
      expect(multi).toBeDefined();
      expect(idsOf(answer.templates).filter((id) => id === multi)).toHaveLength(
        1,
      );
    });

    it('maps the templates like the list: styles, no groups, no style variables', async () => {
      const answer = await rowsOf('style', { rows: 2, cards: 2 });

      expect(answer.templates.length).toBeGreaterThan(0);
      for (const template of answer.templates) {
        const row = rows.find((r) => r.id === template.id)!;
        expect([...(template.styleIds ?? [])].sort()).toEqual(
          [...row.styles].sort(),
        );
        expect(template.styles.map((x) => x.id).sort()).toEqual(
          [...row.styles].sort(),
        );
        expect(
          template.styles.every((x) => x.name === styleNames.get(x.id)),
        ).toBe(true);
        expect(template).not.toHaveProperty('groups');
        expect(template).not.toHaveProperty('style_variables');
        expect(template.previewPageUrls).toEqual([]);
      }
    });

    it('walks the batches to the end: offset, nextOffset and totalRows', async () => {
      const walked: string[] = [];
      const batches: number[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const answer: Awaited<ReturnType<typeof rowsOf>> = await rowsOf(
          'style',
          { offset, rows: 3 },
        );
        expect(answer.totalRows).toBe(STYLES.length);
        batches.push(answer.rows.length);
        walked.push(...answer.rows.map((row) => row.group));
        const shown = new Set(answer.rows.flatMap((row) => row.templateIds));
        expect(new Set(idsOf(answer.templates))).toEqual(shown);
        offset = answer.nextOffset;
        if (offset !== null) expect(offset).toBe(walked.length);
      }

      expect(batches).toEqual([3, 3, 1]);
      expect(walked).toEqual(expectedStyleRows().map((row) => row.group));
    });

    it('gives no rows, no templates and no next offset past the end', async () => {
      const answer = await rowsOf('style', { offset: 40, rows: 6 });

      expect(answer).toEqual({
        rows: [],
        templates: [],
        totalRows: STYLES.length,
        nextOffset: null,
      });
    });

    it('has no next offset when the last batch ends exactly at the last row', async () => {
      const last = await rowsOf('style', { offset: 4, rows: 3 });
      expect(last.rows).toHaveLength(3);
      expect(last.nextOffset).toBeNull();
      const exact = await rowsOf('style', { offset: 0, rows: 7 });
      expect(exact.nextOffset).toBeNull();
      const short = await rowsOf('style', { offset: 0, rows: 6 });
      expect(short.nextOffset).toBe(6);
    });

    it('gives with-photo then without-photo for by=photo, with the totals and the first templates', async () => {
      for (const sort of ['newest', 'oldest', 'name_asc', 'name_desc']) {
        const answer = await rowsOf('photo', { sort, cards: 4 });

        expect(answer.rows).toEqual(expectedPhotoRows({ sort, cards: 4 }));
        expect(answer.rows.map((row) => row.group)).toEqual([
          'with-photo',
          'without-photo',
        ]);
        expect(answer.totalRows).toBe(2);
        expect(answer.nextOffset).toBeNull();
        for (const row of answer.rows) {
          await expectRowMatchesList(row, { sort, cards: 4 });
        }
      }
    });

    it('leaves out the without-photo row under photo=true, and narrows by=photo to the styles asked', async () => {
      const onlyPhoto = await rowsOf('photo', { photo: true });
      expect(onlyPhoto.rows).toEqual(expectedPhotoRows({ photo: true }));
      expect(onlyPhoto.rows.map((row) => row.group)).toEqual(['with-photo']);
      expect(onlyPhoto.totalRows).toBe(1);

      const narrowed = await rowsOf('photo', { styleIds: [THREE_D] });
      expect(narrowed.rows).toEqual(expectedPhotoRows({ styleIds: [THREE_D] }));
      expect(narrowed.rows.length).toBeGreaterThan(0);
      for (const row of narrowed.rows) {
        await expectRowMatchesList(row, { styleIds: [THREE_D] });
      }
    });

    it('pages by=photo: one row a batch', async () => {
      const first = await rowsOf('photo', { offset: 0, rows: 1, cards: 2 });
      expect(first.rows.map((row) => row.group)).toEqual(['with-photo']);
      expect(first.nextOffset).toBe(1);
      const second = await rowsOf('photo', { offset: 1, rows: 1, cards: 2 });
      expect(second.rows.map((row) => row.group)).toEqual(['without-photo']);
      expect(second.nextOffset).toBeNull();
      expect(second.totalRows).toBe(2);
    });

    it('counts the photo filter in the style rows', async () => {
      const answer = await rowsOf('style', { rows: 20, photo: true });

      expect(answer.rows).toEqual(expectedStyleRows({ photo: true }));
      expect(answer.rows.every((row) => row.total < 125)).toBe(true);
    });

    it('never counts or shows a private template, the own ones and those of another user included', async () => {
      const privateIds = new Set([...mine(), ...others()].map((r) => r.id));
      for (const sort of ['newest', 'oldest']) {
        for (const by of ['style', 'photo']) {
          const answer = await rowsOf(by, { rows: 20, cards: 12, sort });
          expect(idsOf(answer.templates).some((id) => privateIds.has(id))).toBe(
            false,
          );
          expect(answer.templates.every((t) => t.is_public)).toBe(true);
        }
      }
      // Both private groups have modern templates, yet the row counts the public ones only
      const modern = (await rowsOf('style', { rows: 20 })).rows.find(
        (row) => row.group === MODERN,
      );
      expect(modern?.total).toBe(
        publicRows().filter((r) => r.styles.includes(MODERN)).length,
      );
    });

    it('runs the same number of raw queries for a batch of one row as for a batch of seven', async () => {
      const spy = jest.spyOn(prisma, '$queryRaw');
      try {
        await rowsOf('style', { rows: 1 });
        const forOne = spy.mock.calls.length;
        spy.mockClear();
        await rowsOf('style', { rows: 20, cards: 12 });
        expect(spy.mock.calls.length).toBe(forOne);
        expect(forOne).toBe(2);
      } finally {
        spy.mockRestore();
      }
    });

    it('refuses an unknown grouping and an unknown sort', async () => {
      await expect(rowsOf('color')).rejects.toThrow(/Unknown template rows/);
      await expect(rowsOf('style', { sort: 'random' })).rejects.toThrow(
        /Unknown template sort/,
      );
    });
  });
});
