/**
 * Real-database checks of the job pages of the XML sitemap
 * (`job-board-sitemap.service.ts`): the rule (a syndicated source, 80
 * characters of full text, not "May be closed" within a day), the manual
 * source never, each job page's last write as stored; and on 150,000
 * postings the pages split the listed postings exactly (each once,
 * `SITEMAP_PAGE_SIZE` a page, the last page the rest), with the
 * plan and page timings, and an OFFSET read of the last page for
 * comparison.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARD_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/public/job-board-sitemap --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every posting it writes uses its own random source names (and random
 * ids under the manual source), and is deleted afterwards.
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../database/prisma-adapter';
import type { PrismaService } from '../../database/prisma.service';
import { MANUAL_POSTING_SOURCE } from '../shared/postings/posting.constants';
import type { JobSearchService } from '../shared/services/job-search.service';
import type { JobBoardSitemapUrlDto } from './dto/job-board-query.dto';
import {
  JobBoardSitemapService,
  SITEMAP_PAGE_SIZE,
  sitemapVisibleSql,
} from './job-board-sitemap.service';

jest.setTimeout(600_000);

const DB_URL = process.env.JOBS_BOARD_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARD_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
/** A source whose terms allow syndication. */
const OPEN = `zz-sitemap-test-${RUN}-open`;
/** A source whose terms do not. */
const CLOSED = `zz-sitemap-test-${RUN}-closed`;
const BULK = `zz-sitemap-test-${RUN}-bulk`;
const BULK_CLOSED = `zz-sitemap-test-${RUN}-bulk-closed`;
const SOURCES = [OPEN, CLOSED, BULK, BULK_CLOSED];
/** The manual postings' external ids (its source is shared, not ours). */
const MANUAL_IDS = [`zz-sitemap-test-${RUN}-manual`];
const DAY = 24 * 60 * 60 * 1000;

describe('the job pages of the sitemap on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const now = new Date();
  const daysAgo = (days: number): Date => new Date(now.getTime() - days * DAY);

  /**
   * A sitemap service with no kept plan, whose terms allow syndication
   * for the open sources and, to prove the code leaves it out anyway, the
   * manual source.
   */
  const sitemapService = (): JobBoardSitemapService =>
    new JobBoardSitemapService(
      prisma as unknown as PrismaService,
      {
        getListingTerms: (source: string) => ({
          attributionName: null,
          syndicationAllowed: [OPEN, BULK, MANUAL_POSTING_SOURCE].includes(
            source,
          ),
        }),
      } as unknown as JobSearchService,
    );

  /** Every job page of the sitemap, page by page, and the page sizes. */
  async function allPages(
    service: JobBoardSitemapService,
  ): Promise<{ urls: JobBoardSitemapUrlDto[]; sizes: number[] }> {
    const { count, pageSize } = await service.summary();
    const pages = Math.ceil(count / pageSize);
    const urls: JobBoardSitemapUrlDto[] = [];
    const sizes: number[] = [];
    for (let page = 0; page < pages; page += 1) {
      const answer = await service.page(page);
      urls.push(...answer.urls);
      sizes.push(answer.urls.length);
    }
    return { urls, sizes };
  }

  beforeAll(async () => {
    const [{ db }] = await prisma.$queryRaw<
      Array<{ db: string }>
    >`SELECT current_database() AS db`;
    if (db !== 'curri_jobs_test') {
      throw new Error(`Refusing to run against ${db}`);
    }
  });

  afterAll(async () => {
    await prisma.jobPosting.deleteMany({ where: { source: { in: SOURCES } } });
    await prisma.jobPosting.deleteMany({
      where: { source: MANUAL_POSTING_SOURCE, external_id: { in: MANUAL_IDS } },
    });
    await prisma.$disconnect();
  });

  describe('the rule', () => {
    const posting = (
      source: string,
      externalId: string,
      data: Partial<Prisma.JobPostingCreateManyInput> = {},
    ): Prisma.JobPostingCreateManyInput => ({
      source,
      external_id: externalId,
      title: `Engineer ${externalId}`,
      company: 'Sitemap Co',
      description:
        'Build the services our customers rely on, review code, and ship changes every week.',
      description_complete: true,
      posted_at: daysAgo(1),
      content_hash: `hash-${externalId}`,
      search_words: ['engineer'],
      ...data,
    });

    beforeAll(async () => {
      await prisma.jobPosting.createMany({
        data: [
          posting(OPEN, 'new'),
          posting(OPEN, 'undated', { posted_at: null }),
          posting(OPEN, 'posted-88-days-ago', { posted_at: daysAgo(88) }),
          // Within the sitemap's day of margin: the page is still indexable.
          posting(OPEN, 'posted-89.5-days-ago', { posted_at: daysAgo(89.5) }),
          posting(OPEN, 'posted-91-days-ago', { posted_at: daysAgo(91) }),
          posting(OPEN, 'expires-in-two-days', {
            expires_at: new Date(now.getTime() + 2 * DAY),
          }),
          posting(OPEN, 'expires-in-an-hour', {
            expires_at: new Date(now.getTime() + 60 * 60 * 1000),
          }),
          posting(OPEN, 'placeholder-text', {
            description: 'No description available.',
          }),
          // Over 1,000 bytes: passes on its stored size, never read.
          posting(OPEN, 'long-text', {
            description: 'Ship and review code every week. '.repeat(40),
          }),
          posting(OPEN, 'expired-an-hour-ago', {
            expires_at: new Date(now.getTime() - 60 * 60 * 1000),
          }),
          posting(OPEN, 'excerpt', { description_complete: false }),
          posting(OPEN, 'a/b c?d=e'),
          posting(CLOSED, 'closed-source'),
          posting(MANUAL_POSTING_SOURCE, MANUAL_IDS[0]),
        ],
      });
    });

    it('lists the described postings of the syndicated sources not May be closed within a day, never the manual source', async () => {
      const { urls } = await allPages(sitemapService());
      const ours = urls.filter((url) =>
        [OPEN, CLOSED, MANUAL_POSTING_SOURCE].includes(url.source),
      );

      expect(ours.map((url) => url.externalId).sort()).toEqual(
        [
          'a/b c?d=e',
          'expires-in-two-days',
          'long-text',
          'new',
          'posted-88-days-ago',
          'undated',
        ].sort(),
      );
      expect(new Set(ours.map((url) => url.source))).toEqual(new Set([OPEN]));
    });

    it('gives each job page the last write of its posting, as stored', async () => {
      const { urls } = await allPages(sitemapService());
      const stored = await prisma.jobPosting.findUniqueOrThrow({
        where: {
          source_external_id: { source: OPEN, external_id: 'undated' },
        },
        select: { updated_at: true },
      });

      expect(
        urls.find((url) => url.source === OPEN && url.externalId === 'undated')
          ?.lastModified,
      ).toBe(stored.updated_at.toISOString());
    });
  });

  describe('over 150,000 postings (pages, timing)', () => {
    it('splits the listed postings into pages of SITEMAP_PAGE_SIZE by id, each once, the last page the rest', async () => {
      // 140,000 postings of a syndicated source, 30% of them left out by
      // the rule (an excerpt, expired, posted 120 days ago: n % 10 = 0, 1,
      // 2), and 10,000 of a source that is not syndicated.
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description,
           description_complete, url, posted_at, expires_at, seniority,
           content_hash, search_words, first_seen_at, last_seen_at,
           updated_at)
        SELECT gen_random_uuid()::text,
               CASE WHEN n <= 140000 THEN ${BULK} ELSE ${BULK_CLOSED} END,
               'bulk-' || n, 'Engineer', 'Bulk ' || (n % 5000), 'Build the services our customers rely on, review code, and ship changes every week.',
               n % 10 <> 0,
               'https://jobs.example/' || n,
               now() AT TIME ZONE 'UTC' - CASE WHEN n % 10 = 2
                 THEN interval '120 days'
                 ELSE make_interval(days => n % 80) END,
               CASE WHEN n % 10 = 1 THEN now() - interval '1 day' END,
               'mid', 'hash', ARRAY['engineer'],
               now() AT TIME ZONE 'UTC' - interval '120 days',
               now() AT TIME ZONE 'UTC',
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 150000) AS n
      `;
      await prisma.$executeRaw`ANALYZE "user_content"."job_postings"`;

      const [recount] = await prisma.$queryRaw<Array<{ listed: number }>>(
        Prisma.sql`
          SELECT count(*)::int AS listed
          FROM "user_content"."job_postings" p
          WHERE ${sitemapVisibleSql([BULK], new Date())}
        `,
      );
      expect(recount.listed).toBe(98_000);

      const service = sitemapService();
      const planStart = performance.now();
      const summary = await service.summary();
      const planMs = performance.now() - planStart;
      // Our postings, and those of any other syndicated source left in the
      // database (none, normally): only ours are counted below.
      expect(summary.pageSize).toBe(SITEMAP_PAGE_SIZE);
      expect(summary.count).toBeGreaterThanOrEqual(98_000);

      const pageMs: number[] = [];
      const urls: JobBoardSitemapUrlDto[] = [];
      const sizes: number[] = [];
      const pages = Math.ceil(summary.count / summary.pageSize);
      for (let page = 0; page < pages; page += 1) {
        const start = performance.now();
        const answer = await service.page(page);
        pageMs.push(performance.now() - start);
        urls.push(...answer.urls);
        sizes.push(answer.urls.length);
      }
      await expect(service.page(pages)).resolves.toEqual({ urls: [] });

      const bulk = urls.filter((url) => url.source === BULK);
      expect(
        sizes.slice(0, -1).every((size) => size === SITEMAP_PAGE_SIZE),
      ).toBe(true);
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(summary.count);
      expect(bulk).toHaveLength(98_000);
      expect(new Set(bulk.map((url) => url.externalId)).size).toBe(98_000);
      expect(
        bulk.every((url) => {
          const n = Number(url.externalId.slice('bulk-'.length));
          return n % 10 > 2;
        }),
      ).toBe(true);
      expect(urls.some((url) => url.source === BULK_CLOSED)).toBe(false);

      // For comparison only: the last page read by OFFSET instead.
      const offsetStart = performance.now();
      await prisma.$queryRaw(Prisma.sql`
        SELECT p.source, p.external_id, p.updated_at
        FROM "user_content"."job_postings" p
        WHERE ${sitemapVisibleSql([BULK], new Date())}
        ORDER BY p.id
        LIMIT ${SITEMAP_PAGE_SIZE} OFFSET ${(pages - 1) * SITEMAP_PAGE_SIZE}
      `);
      const offsetMs = performance.now() - offsetStart;
      console.info(
        `Sitemap on 150,000 postings: plan ${planMs.toFixed(0)} ms; pages ${pageMs.map((ms) => ms.toFixed(0)).join(', ')} ms (${sizes.join(', ')} job pages); the last page by OFFSET ${offsetMs.toFixed(0)} ms`,
      );
      // Generous: a regression shows long before the 30 s statement timeout.
      expect(planMs).toBeLessThan(10_000);
      expect(Math.max(...pageMs)).toBeLessThan(5_000);
    });
  });
});
