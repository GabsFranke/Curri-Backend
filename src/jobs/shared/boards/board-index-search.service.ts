import { Injectable } from '@nestjs/common';
import type { JobPosting } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import type {
  ProviderPage,
  ProviderPaging,
} from '../../interfaces/job-provider.interface';
import type { SearchQuery } from '../../types/job.types';
import { JobProviderError } from '../errors/job-errors';
import { maxPostingAgeDays } from '../postings/posting.constants';
import { postingToListing } from '../postings/posting.mapper';
import { queryWordAlternatives } from '../providers/feed-search.util';
import { buildBoardSearchQuery } from './board-index.query';
import type { BoardSite } from './board-sites';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Paging of the four board providers on both paths: 60 a page (the feed
 * search's answer, `DEFAULT_FEED_MAX_MATCHES`), at most 3 pages
 * (`DEFAULT_MAX_PAGES_PER_QUERY`). The live path answers one page.
 */
export const BOARD_INDEX_PAGING: ProviderPaging = { pageSize: 60, maxPages: 3 };

/** How long an instance trusts the warm state it read of a site. */
export const BOARD_INDEX_WARM_CACHE_MS = 60 * 1000;

/** Options of {@link BoardIndexSearchService.searchPage}. */
export interface BoardIndexSearchOptions {
  /** 1-based page. */
  page: number;
  /**
   * Search the index whatever `warm_at` and `search_disabled` say. Only
   * the dry run script (`scripts/board-index-dry-run.ts`) sets it; a
   * provider never does.
   */
  dryRunIgnoresWarmState?: boolean;
}

/**
 * The search side of the board index, for the four board providers
 * (`BoardIndexProvider`): whether a site answers from the index, and the
 * index search itself ({@link buildBoardSearchQuery}) as a provider page.
 *
 * A site answers from the index once it is warm: `board_index_sites.warm_at`
 * is set (by the job) and `search_disabled` is false (set by hand to send
 * the site back to its live path). Each instance reads that once a
 * {@link BOARD_INDEX_WARM_CACHE_MS} per site.
 *
 * @remarks
 * Environment variables (optional):
 * - `JOBS_MAX_POSTING_AGE_DAYS`: the oldest posting a search shows
 *   (default 30 days), as for every provider; the index keeps every age
 */
@Injectable()
export class BoardIndexSearchService {
  private readonly logger = new LoggerService(BoardIndexSearchService.name);
  private readonly warmStates = new Map<
    string,
    { until: number; warm: Promise<boolean> }
  >();

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Whether `site` answers from the index, read at most once a
   * {@link BOARD_INDEX_WARM_CACHE_MS}. A read that fails (the table not
   * migrated yet, the database down) counts as not warm, so the site's
   * live path answers, which needs no index; it is logged once and not
   * kept, so the next search reads again.
   */
  isWarm(site: BoardSite): Promise<boolean> {
    const now = Date.now();
    const cached = this.warmStates.get(site);
    if (cached && cached.until > now) {
      return cached.warm;
    }
    const warm: Promise<boolean> = this.readWarm(site).catch(
      (error: unknown) => {
        if (this.warmStates.get(site)?.warm === warm) {
          this.warmStates.delete(site);
        }
        this.logger.warn(
          `Board index ${site}: could not read the warm state, so the live path answers: ${error instanceof Error ? error.message : String(error)}`,
        );
        return false;
      },
    );
    this.warmStates.set(site, { until: now + BOARD_INDEX_WARM_CACHE_MS, warm });
    return warm;
  }

  /**
   * One page of `site`'s index search, or null when the site is not warm
   * (its provider then answers from the live path). A query without
   * words finds nothing. The page carries the stored postings themselves
   * (`postings`, written by the job with the company resolved) and their
   * listings ({@link postingToListing}); nothing is copied or written.
   * `newestPostedAt` is the page's first date; the page holds postings
   * posted within `JOBS_MAX_POSTING_AGE_DAYS` or undated.
   * The search runs in a transaction that first sets `plan_cache_mode` to
   * `force_custom_plan`, so it is never run on a generic plan.
   *
   * @throws JobProviderError `http` when the index search fails (a warm
   *   state that cannot be read only means not warm, {@link isWarm})
   */
  async searchPage(
    site: BoardSite,
    query: SearchQuery,
    options: BoardIndexSearchOptions,
  ): Promise<ProviderPage | null> {
    try {
      if (!options.dryRunIgnoresWarmState && !(await this.isWarm(site))) {
        return null;
      }
      const groups = queryWordAlternatives(query.query);
      if (groups.length === 0) {
        return { listings: [], hasMore: false };
      }
      const { pageSize } = BOARD_INDEX_PAGING;
      // The engine keeps one prepared statement per connection; after five
      // runs Postgres may give it a generic plan, which walks the ordering
      // index for a rare word. Each search is planned for its own values.
      const [, rows] = await this.prisma.$transaction([
        this.prisma.$executeRaw`SET LOCAL plan_cache_mode = force_custom_plan`,
        this.prisma.$queryRaw<JobPosting[]>(
          buildBoardSearchQuery({
            site,
            groups,
            remote: query.filters?.remote === true,
            country: query.filters?.country?.trim().toUpperCase() || undefined,
            cutoff: new Date(Date.now() - maxPostingAgeDays() * DAY_MS),
            page: options.page,
            pageSize,
          }),
        ),
      ]);
      const pageRows = rows.slice(0, pageSize);
      return {
        listings: pageRows.map(postingToListing),
        postings: pageRows,
        hasMore: rows.length > pageSize,
        newestPostedAt: pageRows[0]?.posted_at ?? undefined,
      };
    } catch (error) {
      throw new JobProviderError(
        site,
        'http',
        `Board index ${site}: the index search failed`,
        { cause: error },
      );
    }
  }

  private async readWarm(site: BoardSite): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<Array<{ warm: boolean }>>`
      SELECT warm_at IS NOT NULL AND NOT search_disabled AS warm
      FROM "user_content"."board_index_sites"
      WHERE site = ${site}
    `;
    return row?.warm === true;
  }
}
