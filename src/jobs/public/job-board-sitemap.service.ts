import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import {
  DAY_MS,
  MANUAL_POSTING_SOURCE,
  STALE_POSTED_DAYS,
} from '../shared/postings/posting.constants';
import { JobSearchService } from '../shared/services/job-search.service';
import type {
  JobBoardSitemapPageResponseDto,
  JobBoardSitemapResponseDto,
} from './dto/job-board-query.dto';

/**
 * Job pages per sitemap page: far below Google's 50,000, so the jobs added
 * between two plans ({@link SITEMAP_PLAN_TTL_MS}) still fit, and a page's
 * JSON (about 110 bytes a job) stays under the 2 MB the Next.js data
 * cache keeps.
 */
export const SITEMAP_PAGE_SIZE = 10_000;

/**
 * How much sooner than the job page the sitemap drops a job nearing "May
 * be closed" (its expiry, or {@link STALE_POSTED_DAYS} since posting): a
 * sitemap is served from caches for up to a few hours, and must not list
 * a page that has turned noindex meanwhile.
 */
export const SITEMAP_MARGIN_MS = DAY_MS;

/**
 * Fewest characters of description a listed job has, trimmed (the
 * requirement extractor's bar for a real description): a shorter one is a
 * thin page, or a provider's "No description available." placeholder.
 * The frontend's `MIN_INDEXABLE_DESCRIPTION_CHARS` is the same.
 */
export const MIN_INDEXABLE_DESCRIPTION_CHARS = 80;

/**
 * Stored size from which a description passes the length check unread: at
 * 4 bytes a character at most, it holds 250 characters. Below it the text
 * is trimmed and counted. `octet_length` reads the stored size without
 * decompressing, so the plan never decompresses the long descriptions:
 * on 300,000 postings of about 4.4 KB, counting every description made
 * the plan 4.8 s and a page 0.85 s; this keeps them at 0.76 s and 0.12 s.
 */
export const DESCRIPTION_CHECK_UNREAD_FROM_BYTES = 1000;

/** Most job pages one sitemap page lists (Google's limit per sitemap). */
export const SITEMAP_MAX_URLS = 50_000;

/**
 * How long one instance keeps its plan of the pages before it makes another
 * (only when a sitemap is asked for: no timer). The plan is the count and
 * the page boundaries only; every page read applies the rule again, so an
 * older plan never lists a closed job. Six hours keeps the full-table scan
 * rare, while pages grow by only a few hours of new jobs, and two
 * instances' page boundaries, planned apart, differ little.
 */
export const SITEMAP_PLAN_TTL_MS = 6 * 60 * 60_000;

/**
 * Longest one plan may take: the database stops its reads at
 * `statement_timeout` (30 s, set in the plan's transaction), and Prisma
 * closes the transaction itself a little later.
 */
export const SITEMAP_PLAN_TRANSACTION_TIMEOUT_MS = 40_000;

/** How the sitemap pages split the indexable postings, on one instance. */
interface SitemapPlan {
  /** The sources whose postings may be listed. */
  sources: string[];
  /** Indexable postings when the plan was made. */
  count: number;
  /**
   * The first posting id of each page, ascending: page i holds the ids
   * from `starts[i]` up to, not including, `starts[i + 1]` (the last page
   * has no end).
   */
  starts: string[];
  /** Epoch ms when the plan was made. */
  madeAt: number;
}

/**
 * The sitemap's rule, the ONE place it is spelled: the `job_postings` row
 * `p` may be listed when it is from one of `sources` (the sources Curri
 * syndicates), has its full text (at least
 * {@link MIN_INDEXABLE_DESCRIPTION_CHARS} once trimmed of spaces, tabs and
 * line breaks, counted only below
 * {@link DESCRIPTION_CHECK_UNREAD_FROM_BYTES}; not a Careerjet excerpt nor a
 * board job still waiting for its text), and is not "May be closed" within
 * {@link SITEMAP_MARGIN_MS}: it expires after that margin (or has no
 * expiry), and was posted at most {@link STALE_POSTED_DAYS} days ago less
 * that margin (or is undated). The job page (`isIndexableJob` in the
 * frontend) asks search engines to index these, and the ones the margin
 * holds back. `posted_at` holds UTC without a time zone (the house rule).
 */
export function sitemapVisibleSql(
  sources: readonly string[],
  now: Date,
): Prisma.Sql {
  const expiresAfter = new Date(now.getTime() + SITEMAP_MARGIN_MS);
  const postedSince = new Date(
    now.getTime() - STALE_POSTED_DAYS * DAY_MS + SITEMAP_MARGIN_MS,
  );
  return Prisma.sql`p.source = ANY(${[...sources]}::text[])
      AND p.description_complete
      AND CASE
        WHEN octet_length(p.description) < ${MIN_INDEXABLE_DESCRIPTION_CHARS}
          THEN false
        WHEN octet_length(p.description) >= ${DESCRIPTION_CHECK_UNREAD_FROM_BYTES}
          THEN true
        ELSE char_length(btrim(p.description, ' ' || chr(9) || chr(10) || chr(13)))
          >= ${MIN_INDEXABLE_DESCRIPTION_CHARS}
      END
      AND (p.expires_at IS NULL OR p.expires_at > ${expiresAfter}::timestamptz)
      AND (p.posted_at IS NULL
        OR p.posted_at >= (${postedSince}::timestamptz AT TIME ZONE 'UTC'))`;
}

/**
 * The job pages of the XML sitemap (`GET job-board/sitemap` and
 * `GET job-board/sitemap/:page`), split into pages of
 * {@link SITEMAP_PAGE_SIZE} by posting id, the order nothing ever changes.
 *
 * Each instance keeps a plan for {@link SITEMAP_PLAN_TTL_MS}: the sources
 * to list (the distinct sources of `job_postings` whose listing terms say
 * `syndicationAllowed`, never the private manual source), the count, and
 * the first id of each page, read in one pass. A page then reads its own
 * id range only, so no page skips the rows of the pages before it (no
 * OFFSET), and the rule ({@link sitemapVisibleSql}) is applied again at
 * read time: a job that closed since the plan is left out. Ranges cover
 * every id (the first page has no lower bound, the last no upper one), so
 * a job added since the plan lands in exactly one page; a page lists at
 * most {@link SITEMAP_MAX_URLS}, and logs a warning when it holds more.
 * One plan at a time
 * (callers share it); a failed plan is not kept, and the next call tries
 * again.
 */
@Injectable()
export class JobBoardSitemapService {
  private readonly logger = new LoggerService(JobBoardSitemapService.name);
  private current?: SitemapPlan;
  private planning?: Promise<SitemapPlan>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: JobSearchService,
  ) {}

  /** `GET job-board/sitemap`: how many job pages, and how many per page. */
  async summary(): Promise<JobBoardSitemapResponseDto> {
    const plan = await this.plan();
    return { count: plan.count, pageSize: SITEMAP_PAGE_SIZE };
  }

  /**
   * `GET job-board/sitemap/:page`: the job pages of one page, by posting
   * id; none for a page outside the plan.
   */
  async page(page: number): Promise<JobBoardSitemapPageResponseDto> {
    const plan = await this.plan();
    const start =
      Number.isInteger(page) && page >= 0 ? plan.starts[page] : undefined;
    if (start === undefined) {
      return { urls: [] };
    }
    const end = plan.starts[page + 1];
    // One row past the cap tells a full page from an overfull one.
    const rows = await this.prisma.$queryRaw<
      Array<{ source: string; external_id: string; updated_at: Date }>
    >(Prisma.sql`
      SELECT p.source, p.external_id, p.updated_at
      FROM "user_content"."job_postings" p
      WHERE ${sitemapVisibleSql(plan.sources, new Date())}
        ${page === 0 ? Prisma.empty : Prisma.sql`AND p.id >= ${start}`}
        ${end === undefined ? Prisma.empty : Prisma.sql`AND p.id < ${end}`}
      ORDER BY p.id
      LIMIT ${SITEMAP_MAX_URLS + 1}
    `);
    if (rows.length > SITEMAP_MAX_URLS) {
      this.logger.warn(
        `Sitemap page ${page} holds more than ${SITEMAP_MAX_URLS} job pages; the rest wait for the next plan`,
      );
      rows.length = SITEMAP_MAX_URLS;
    }
    return {
      urls: rows.map((row) => ({
        source: row.source,
        externalId: row.external_id,
        lastModified: row.updated_at.toISOString(),
      })),
    };
  }

  /** The kept plan while fresh, else a new one (shared by every caller). */
  private plan(): Promise<SitemapPlan> {
    const current = this.current;
    if (current && Date.now() - current.madeAt < SITEMAP_PLAN_TTL_MS) {
      return Promise.resolve(current);
    }
    if (!this.planning) {
      this.planning = this.makePlan(new Date())
        .then((plan) => {
          this.current = plan;
          return plan;
        })
        .finally(() => {
          this.planning = undefined;
        });
    }
    return this.planning;
  }

  /**
   * In one transaction whose reads stop after 30 s: the distinct sources
   * of `job_postings` (a skip scan of the `(source, external_id)` unique
   * index, one probe per source), kept when their terms allow syndication;
   * then, in one pass over the postings the rule lets through, their count
   * and every {@link SITEMAP_PAGE_SIZE}th id.
   */
  private async makePlan(now: Date): Promise<SitemapPlan> {
    return this.prisma.$transaction(
      async (tx) => {
        // A stuck read fails instead of holding every caller.
        await tx.$executeRaw`SET LOCAL statement_timeout = '30s'`;
        const stored = await tx.$queryRaw<Array<{ source: string }>>(
          Prisma.sql`
            WITH RECURSIVE s AS (
              (SELECT p.source FROM "user_content"."job_postings" p
               ORDER BY p.source LIMIT 1)
              UNION ALL
              SELECT (
                SELECT p.source FROM "user_content"."job_postings" p
                WHERE p.source > s.source
                ORDER BY p.source LIMIT 1
              )
              FROM s
              WHERE s.source IS NOT NULL
            )
            SELECT s.source FROM s WHERE s.source IS NOT NULL
          `,
        );
        const sources = stored
          .map((row) => row.source)
          .filter(
            (source) =>
              source !== MANUAL_POSTING_SOURCE &&
              this.search.getListingTerms(source).syndicationAllowed === true,
          );
        if (sources.length === 0) {
          return { sources, count: 0, starts: [], madeAt: now.getTime() };
        }
        const marks = await tx.$queryRaw<Array<{ id: string; total: number }>>(
          Prisma.sql`
            SELECT r.id, r.total
            FROM (
              SELECT p.id,
                row_number() OVER (ORDER BY p.id) AS n,
                (count(*) OVER ())::int AS total
              FROM "user_content"."job_postings" p
              WHERE ${sitemapVisibleSql(sources, now)}
            ) r
            WHERE r.n % ${SITEMAP_PAGE_SIZE} = 1
            ORDER BY r.id
          `,
        );
        return {
          sources,
          count: marks[0]?.total ?? 0,
          starts: marks.map((mark) => mark.id),
          madeAt: now.getTime(),
        };
      },
      { timeout: SITEMAP_PLAN_TRANSACTION_TIMEOUT_MS },
    );
  }
}
