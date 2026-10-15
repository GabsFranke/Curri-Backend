import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { ATS_COMPANIES } from '../providers/ats/ats-companies';
import {
  BOARD_QUARANTINE_AFTER_STARTS,
  type BoardStatus,
} from './board-schedule';
import { BOARD_SITES, type BoardSite } from './board-sites';
import { boardDisplayName, boardSlugKey, isBoardSlug } from './board-url.util';
import {
  COMMON_CRAWL_SEED,
  COMMON_CRAWL_SEED_CRAWL_ID,
} from './seed/common-crawl-2026-39';

/**
 * Where a board was first found, which also orders the first reads:
 * `list` (the starter list, `ATS_COMPANIES`), then `link` (a stored
 * posting's URL), then `crawl` (Common Crawl, most captures first).
 */
export type BoardOrigin = 'list' | 'link' | 'crawl';

/** {@link BoardOrigin}s in read order. */
export const BOARD_ORIGINS: readonly BoardOrigin[] = ['list', 'link', 'crawl'];

/**
 * Where a board's company name came from: the starter list, the board's
 * own feed, the posting whose link revealed the board, or the slug
 * (`boardDisplayName`).
 */
export type CompanyNameSource = 'list' | 'feed' | 'link' | 'slug';

/**
 * {@link CompanyNameSource}s from worst to best: a name from a better
 * source replaces one from a worse source, never the other way round; a
 * starter list name always replaces the stored one.
 */
export const COMPANY_NAME_SOURCES: readonly CompanyNameSource[] = [
  'slug',
  'link',
  'feed',
  'list',
];

/** Boards written per INSERT. */
export const BOARD_INSERT_BATCH = 500;

/** A board to add to the registry ({@link BoardRegistryService.addBoards}). */
export interface NewBoard {
  /** As found (case kept); a Lever EU board is `eu:<slug>`. */
  slug: string;
  origin: BoardOrigin;
  companyName: string;
  companyNameSource: CompanyNameSource;
  /** Common Crawl captures (crawl seeds only). */
  captures?: number | null;
  /** The crawl that listed it (crawl seeds only). */
  crawlId?: string | null;
}

/** What a seed did: boards in it, and how many of them were new. */
export interface SeedResult {
  boards: number;
  added: number;
}

/** A board due for a read ({@link BoardRegistryService.dueBoards}). */
export interface DueBoard {
  id: string;
  slug: string;
  status: BoardStatus;
  origin: BoardOrigin;
  company_name: string | null;
  company_name_source: CompanyNameSource | null;
  captures: number | null;
  next_refresh_at: Date | null;
  last_read_had_jobs: boolean;
  unfinished_reads: number;
  consecutive_missing: number;
  consecutive_failures: number;
}

/**
 * The company board registry (`company_boards`): seeds it from the
 * starter list and the committed Common Crawl seed, adds boards found
 * elsewhere, and lists the boards due for a read.
 *
 * A board is unique per site by its lowercase slug (`slug_key`); `slug`
 * keeps the case it was found in. Adding a board that exists never
 * creates a second row: the starter list's slug, origin and name win; a
 * slug in another case replaces a stored slug that is all lowercase (a
 * lowercased crawl seed), never a cased one, so a site whose API cares
 * about case reads the board as found; any other source only names the
 * board when its name source is better ({@link COMPANY_NAME_SOURCES}), and
 * a crawl only fills `captures` and `crawl_id` when they are unset. Every
 * write runs in the caller's transaction, which starts with the lease
 * guard.
 */
@Injectable()
export class BoardRegistryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The `site` value of the rows of `site`: the site itself; another name
   * only in tests, so a spec seeds rows of its own (the slug rules stay
   * those of `site`).
   */
  protected rowSite(site: BoardSite): string {
    return site;
  }

  /** Seeds the boards of `ATS_COMPANIES` (origin `list`, names authoritative). */
  async seedStarterList(tx: Prisma.TransactionClient): Promise<SeedResult> {
    const result: SeedResult = { boards: 0, added: 0 };
    for (const site of BOARD_SITES) {
      const boards = ATS_COMPANIES[site].map((company): NewBoard => {
        const slug = company.slug.trim();
        const name = company.name?.trim();
        return {
          slug,
          origin: 'list',
          companyName: name || boardDisplayName(slug),
          companyNameSource: name ? 'list' : 'slug',
        };
      });
      result.boards += boards.length;
      result.added += await this.addBoards(tx, site, boards);
    }
    return result;
  }

  /**
   * Seeds the committed Common Crawl seed (origin `crawl`, named from the
   * slug, with its captures and crawl id).
   */
  async seedCrawlFile(tx: Prisma.TransactionClient): Promise<SeedResult> {
    const result: SeedResult = { boards: 0, added: 0 };
    for (const site of BOARD_SITES) {
      const boards = COMMON_CRAWL_SEED[site].map(
        ([slug, captures]): NewBoard => ({
          slug,
          origin: 'crawl',
          companyName: boardDisplayName(slug),
          companyNameSource: 'slug',
          captures,
          crawlId: COMMON_CRAWL_SEED_CRAWL_ID,
        }),
      );
      result.boards += boards.length;
      result.added += await this.addBoards(tx, site, boards);
    }
    return result;
  }

  /**
   * Adds `boards` of `site` as `pending`, in batches of
   * {@link BOARD_INSERT_BATCH}; a slug that is no board slug is skipped,
   * and a slug listed twice counts once (first wins). For a board that
   * exists, see the class comment.
   *
   * @returns How many boards were new
   */
  async addBoards(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    boards: readonly NewBoard[],
  ): Promise<number> {
    const unique = new Map<string, NewBoard>();
    for (const board of boards) {
      const key = boardSlugKey(board.slug);
      if (isBoardSlug(site, board.slug) && !unique.has(key)) {
        unique.set(key, board);
      }
    }
    const rows = [...unique.entries()];
    let added = 0;
    for (let start = 0; start < rows.length; start += BOARD_INSERT_BATCH) {
      added += await this.insertBatch(
        tx,
        site,
        rows.slice(start, start + BOARD_INSERT_BATCH),
      );
    }
    return added;
  }

  /**
   * Sets the retired boards of `site` among `links` back to `pending`
   * (due at once, the 404 count cleared) when the posting naming them was
   * first stored after their last read: a new link to a board that was
   * gone.
   *
   * @param links - Slug keys, each with when its posting was first stored
   * @returns How many boards came back
   */
  async reviveRetired(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    links: ReadonlyArray<{ slugKey: string; foundAt: Date }>,
  ): Promise<number> {
    if (links.length === 0) {
      return 0;
    }
    return tx.$executeRaw`
      UPDATE "user_content"."company_boards" AS b
      SET status = 'pending',
          next_refresh_at = NULL,
          consecutive_missing = 0,
          updated_at = now() AT TIME ZONE 'UTC'
      FROM unnest(
        ${links.map((link) => link.slugKey)}::text[],
        ${links.map((link) => link.foundAt.toISOString())}::timestamptz[]
      ) AS l(slug_key, found_at)
      WHERE b.site = ${this.rowSite(site)}
        AND b.slug_key = l.slug_key
        AND b.status = 'retired'
        AND (b.last_read_at IS NULL OR l.found_at > b.last_read_at)
    `;
  }

  /**
   * The boards of `site` due at `now`, in read order: `pending` boards
   * first (starter list, then links, then crawl by captures descending),
   * then the others by oldest `next_refresh_at`. Retired boards and
   * boards whose last {@link BOARD_QUARANTINE_AFTER_STARTS} reads never
   * finished are left out.
   */
  dueBoards(site: BoardSite, now: Date): Promise<DueBoard[]> {
    return this.prisma.$queryRaw<DueBoard[]>`
      SELECT id, slug, status, origin, company_name, company_name_source,
             captures, next_refresh_at, last_read_had_jobs, unfinished_reads,
             consecutive_missing, consecutive_failures
      FROM "user_content"."company_boards"
      WHERE site = ${this.rowSite(site)}
        AND status <> 'retired'
        AND unfinished_reads < ${BOARD_QUARANTINE_AFTER_STARTS}
        AND (next_refresh_at IS NULL OR next_refresh_at <= ${now}::timestamptz)
      ORDER BY (status = 'pending') DESC,
        CASE WHEN status = 'pending'
          THEN array_position(${BOARD_ORIGINS}::text[], origin) END,
        CASE WHEN status = 'pending' THEN captures END DESC NULLS LAST,
        next_refresh_at ASC NULLS FIRST,
        slug_key
    `;
  }

  /** One INSERT of {@link addBoards}; returns how many rows were new. */
  private async insertBatch(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    batch: ReadonlyArray<[string, NewBoard]>,
  ): Promise<number> {
    // The stored name gives way to a starter list name, or to one from a
    // better source.
    const nameWins = Prisma.sql`(
      EXCLUDED.company_name_source = 'list'
      OR array_position(${COMPANY_NAME_SOURCES}::text[], EXCLUDED.company_name_source)
        > COALESCE(array_position(${COMPANY_NAME_SOURCES}::text[], b.company_name_source), 0)
    )`;
    const rows = await tx.$queryRaw<Array<{ inserted: boolean }>>`
      INSERT INTO "user_content"."company_boards" AS b
        (id, site, slug, slug_key, origin, company_name, company_name_source,
         captures, crawl_id, created_at, updated_at)
      SELECT gen_random_uuid()::text, ${this.rowSite(site)}, r.slug, r.slug_key, r.origin,
             r.company_name, r.company_name_source, r.captures, r.crawl_id,
             now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'
      FROM unnest(
        ${batch.map(([, board]) => board.slug)}::text[],
        ${batch.map(([key]) => key)}::text[],
        ${batch.map(([, board]) => board.origin)}::text[],
        ${batch.map(([, board]) => board.companyName)}::text[],
        ${batch.map(([, board]) => board.companyNameSource)}::text[],
        ${batch.map(([, board]) => board.captures ?? null)}::int[],
        ${batch.map(([, board]) => board.crawlId ?? null)}::text[]
      ) AS r(slug, slug_key, origin, company_name, company_name_source,
             captures, crawl_id)
      ON CONFLICT (site, slug_key) DO UPDATE SET
        slug = CASE
          WHEN EXCLUDED.origin = 'list' OR b.slug = b.slug_key
            THEN EXCLUDED.slug
          ELSE b.slug END,
        origin = CASE WHEN EXCLUDED.origin = 'list' THEN 'list' ELSE b.origin END,
        company_name = CASE WHEN ${nameWins}
          THEN EXCLUDED.company_name ELSE b.company_name END,
        company_name_source = CASE WHEN ${nameWins}
          THEN EXCLUDED.company_name_source ELSE b.company_name_source END,
        captures = COALESCE(b.captures, EXCLUDED.captures),
        crawl_id = COALESCE(b.crawl_id, EXCLUDED.crawl_id),
        updated_at = EXCLUDED.updated_at
      WHERE (EXCLUDED.origin = 'list'
              AND (b.slug <> EXCLUDED.slug OR b.origin <> 'list'))
         OR (b.slug = b.slug_key AND b.slug <> EXCLUDED.slug)
         OR (${nameWins}
              AND (b.company_name IS DISTINCT FROM EXCLUDED.company_name
                OR b.company_name_source IS DISTINCT FROM EXCLUDED.company_name_source))
         OR (b.captures IS NULL AND EXCLUDED.captures IS NOT NULL)
         OR (b.crawl_id IS NULL AND EXCLUDED.crawl_id IS NOT NULL)
      RETURNING (xmax = 0) AS inserted
    `;
    return rows.filter((row) => row.inserted).length;
  }
}
