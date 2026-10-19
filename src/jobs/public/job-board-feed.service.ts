import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JobPosting } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { isScorable } from '../dashboard/core/custom-description.util';
import {
  DEFAULT_FEED_LIMIT,
  FeedFacetsResponseDto,
  FeedItemDto,
} from '../dashboard/feed/dto/feed.dto';
import { SalaryOptionsResponseDto } from '../dashboard/feed/dto/salary-options.dto';
import { isStalePosting } from '../dashboard/feed/feed-query.builder';
import { toJobRequirementsDto } from '../dashboard/feed/job-feed.service';
import { SalaryOptionsService } from '../dashboard/feed/salary-options.service';
import { postingToJobListingDto } from '../dto/job.mappers';
import { jobNotFoundError } from '../dto/jobs-http-errors';
import type {
  ProviderListingTerms,
  SearchClient,
} from '../interfaces/job-provider.interface';
import { JobCacheService } from '../shared/cache/job-cache.service';
import {
  BOARD_SORTS,
  type BoardSortRow,
  loadedStacks,
  pageStackKey,
  pageStacks,
  toFeedFacets,
} from '../shared/feed/posting-feed.query';
import {
  boardSeenAt,
  postingSeenAt,
  seenSinceSql,
  unseenSince,
} from '../shared/postings/posting-seen';
import {
  type DedupRow,
  dedupListing,
  mergedCopies,
  postingKey,
} from '../shared/postings/posting.mapper';
import {
  DAY_MS,
  maxPostingAgeDays,
} from '../shared/postings/posting.constants';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import {
  JobSearchService,
  searchesPerLocation,
} from '../shared/services/job-search.service';
import type { CachedJobRequirements } from '../shared/types/job-requirements.types';
import type {
  JobBoardFacetsQueryDto,
  JobBoardFeedQueryDto,
  JobBoardFeedResponseDto,
  JobBoardPostingResponseDto,
  JobBoardSalaryOptionsQueryDto,
  JobBoardSearchStateDto,
} from './dto/job-board-query.dto';
import { JobBoardWhereResolver } from './job-board-where.resolver';

/**
 * Most postings in a board base set (the latest jobs, or a search's jobs):
 * the visitor's stand-in for a user's feed rows, after which the filters,
 * sorts and stacks apply.
 */
export const BOARD_BASE_MAX_ROWS = 2000;

/** How long one instance keeps the latest jobs (the same for everyone). */
export const BOARD_LATEST_TTL_MS = 60_000;

/**
 * How long a visitor's search waits for the job sites before it answers
 * with what it has (`search.pending` while some are still asked).
 */
export const BOARD_SEARCH_WAIT_MS = 3000;

/** The search state of an answer with nothing left to ask. */
const SETTLED: JobBoardSearchStateDto = {
  pending: false,
  degraded: false,
  unavailable: false,
};

/** The columns of the latest-jobs read: what deduplication compares. */
export type LatestRow = DedupRow;

/**
 * The board's visibility rule, the ONE place it is spelled (the latest
 * jobs and the board stats read it): the `job_postings` row aliased
 * `alias` is from one of `sources`, has a description (a board job still
 * waiting for its text never shows; an excerpt does), is not expired, was
 * posted within `maxAgeDays` days (an undated one counted from its
 * first-seen date) and was seen within the seen rule's window
 * ({@link seenSinceSql}). Timestamps follow the house rules: the columns
 * hold UTC without a time zone.
 *
 * @throws Error when `alias` is not a plain identifier
 */
export function boardVisibleSql(
  alias: string,
  sources: readonly string[],
  now: Date,
  maxAgeDays: number,
): Prisma.Sql {
  // Validates the alias before it is written into the SQL.
  const seen = seenSinceSql(alias, unseenSince(now));
  const p = Prisma.raw(alias);
  const ageCutoff = new Date(now.getTime() - maxAgeDays * DAY_MS);
  return Prisma.sql`${p}.source = ANY(${[...sources]}::text[])
      AND ${p}.description <> ''
      AND (${p}.expires_at IS NULL OR ${p}.expires_at > now())
      AND coalesce(${p}.posted_at, ${p}.first_seen_at) >= (${ageCutoff}::timestamptz AT TIME ZONE 'UTC')
      AND ${seen}`;
}

/**
 * The latest jobs, one raw read newest first (`job_postings_latest_idx`,
 * walked in order with no sort): the postings {@link boardVisibleSql} lets
 * through, ordered by the same date expression as its age rule, at most
 * one more than {@link BOARD_BASE_MAX_ROWS}: that extra row only says more
 * jobs match than the base holds, and is never listed.
 */
export function latestJobsSql(
  sources: readonly string[],
  now: Date,
  maxAgeDays: number,
): Prisma.Sql {
  return Prisma.sql`
    SELECT p.id, p.source, p.external_id, p.url, p.title, p.company,
           p.is_remote, p.remote_scope, p.location_restrictions
    FROM "user_content"."job_postings" p
    WHERE ${boardVisibleSql('p', sources, now, maxAgeDays)}
    ORDER BY coalesce(p.posted_at, p.first_seen_at) DESC, p.id
    LIMIT ${BOARD_BASE_MAX_ROWS + 1}
  `;
}

/** Per-request inputs of {@link toBoardFeedItem}. */
export interface BoardItemContext {
  now: Date;
  /** true = description snippet (feed), false = full text (detail). */
  snippet: boolean;
  /** Listing terms of a posting source. */
  listingTerms: (source: string) => ProviderListingTerms;
  /** Fresh requirements cache entries by content hash. */
  requirements: ReadonlyMap<string, CachedJobRequirements>;
  /** The newest read of a board listing each posting ({@link boardSeenAt}). */
  boardSeenAt: ReadonlyMap<string, Date>;
}

/**
 * A posting as a visitor's `FeedItem`: a neutral state (`firstFoundAt` =
 * `first_seen_at`, `lastFoundAt` = when it was last seen, nothing seen,
 * saved, hidden, applied or tailored), never new, no match and no scoring;
 * `isStale` and `providerLastSeenAt` from the seen rule
 * ({@link postingSeenAt}); `scorable` as for a user with no pasted
 * description; skill chips from the requirements cache (no model call).
 */
export function toBoardFeedItem(
  posting: JobPosting,
  ctx: BoardItemContext,
): FeedItemDto {
  const seenAt = postingSeenAt(
    posting.last_seen_at,
    ctx.boardSeenAt.get(posting.id),
  );
  return {
    postingId: posting.id,
    job: postingToJobListingDto(posting, {
      snippet: ctx.snippet,
      terms: ctx.listingTerms(posting.source),
    }),
    state: {
      firstFoundAt: posting.first_seen_at.toISOString(),
      lastFoundAt: seenAt.toISOString(),
      seenAt: null,
      savedAt: null,
      hiddenAt: null,
      appliedAt: null,
      tailoredCvId: null,
      hasCustomDescription: false,
    },
    isNew: false,
    isStale: isStalePosting(posting, seenAt, ctx.now),
    providerLastSeenAt: seenAt.toISOString(),
    match: null,
    scoreOutdated: false,
    outdatedReason: null,
    scorable: isScorable({ posting, custom_description: null }),
    requirements: toJobRequirementsDto(
      ctx.requirements.get(posting.content_hash),
    ),
    scoring: null,
    scoringRunId: null,
  };
}

/**
 * Ids of the other stored postings merged into a base posting (the same job
 * from another site), by its id; postings without merged copies are absent.
 */
type BoardCopies = Record<string, string[]>;

/** A base set: posting ids in base order, and how complete it is. */
interface BoardBase {
  ids: string[];
  copies: BoardCopies;
  search: JobBoardSearchStateDto;
  /** true for a search's jobs: `relevance` keeps the base order. */
  searched: boolean;
  /** More jobs match than the base holds ({@link BOARD_BASE_MAX_ROWS}). */
  capped: boolean;
}

/**
 * The latest jobs' ids in base order, the copies merged into them, and
 * whether more match than they hold.
 */
interface LatestIds {
  ids: string[];
  copies: BoardCopies;
  capped: boolean;
}

/**
 * The public job board over the whole catalog (`job_postings`), for
 * visitors with no account: the latest jobs, or a visitor's search, with
 * the dashboard's posting filters, sorts and company stacks applied over a
 * base set of at most {@link BOARD_BASE_MAX_ROWS} postings. Only the
 * public-board sources (`JobSearchService.getPublicBoardSources`) ever
 * show or are searched; the latest jobs are database reads only.
 */
@Injectable()
export class JobBoardFeedService {
  /** The latest jobs of this instance, while fresh. */
  private latest?: { expiresAt: number; ids: Promise<LatestIds> };

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: JobSearchService,
    private readonly dedup: DeduplicationService,
    private readonly jobCache: JobCacheService,
    private readonly where: JobBoardWhereResolver,
    private readonly salaryOptions: SalaryOptionsService,
  ) {}

  /**
   * `GET job-board/feed`: one page over the base set, filtered, sorted and
   * paged as the dashboard feed is (`stack` pages company stacks,
   * `stackKey` one stack flat). `total` counts within the base. A page
   * past the end has no items and `hasMore: false`. `relevance` keeps the
   * order a search found its jobs in; without search words it is `found`.
   * `baseTotal` is the number of jobs the list draws from (the base set,
   * duplicates dropped, before filters); `baseCapped` says more jobs match
   * than {@link BOARD_BASE_MAX_ROWS}, so the list holds only the newest (or
   * first found) of them.
   *
   * @param client - The visitor, for the job sites that need the end user
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   */
  async getFeed(
    query: JobBoardFeedQueryDto,
    client?: SearchClient,
  ): Promise<JobBoardFeedResponseDto> {
    const now = new Date();
    const { rows, search, capped, baseTotal } = await this.orderedRows(
      query,
      client,
      now,
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_FEED_LIMIT;
    const skip = (page - 1) * limit;
    const paging = { page, limit, search, baseTotal, baseCapped: capped };
    if (query.stackKey !== undefined) {
      const one = pageStackKey(rows, query.stackKey, skip, limit);
      return {
        items: await this.itemsOf(one.postingIds, now),
        total: one.total,
        hasMore: one.hasMore,
        ...paging,
      };
    }
    if (query.stack === true && !query.companies?.length) {
      const stacked = pageStacks(rows, skip, limit);
      const items = await this.itemsOf(
        stacked.stacks.flatMap((stack) => stack.held),
        now,
      );
      return {
        items,
        total: stacked.total,
        hasMore: stacked.hasMore,
        stacks: loadedStacks(
          stacked,
          new Set(items.map((item) => item.postingId)),
        ),
        stackTotal: stacked.stackTotal,
        ...paging,
      };
    }
    const ids = rows.slice(skip, skip + limit).map((row) => row.id);
    return {
      items: await this.itemsOf(ids, now),
      total: rows.length,
      hasMore: skip + ids.length < rows.length,
      ...paging,
    };
  }

  /**
   * The ids of the jobs the board shows for `query`, in its order (every
   * page, not stacked: the base set filtered and sorted as {@link getFeed}
   * pages it), at most `max`, and the other stored postings deduplication
   * merged into each of them (the same job from another site, by its id;
   * an id without copies is absent). A signed-in user brings them into the
   * inbox (`BoardImportService`).
   *
   * @param client - The user, for the job sites that need the end user
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   */
  async orderedIds(
    query: JobBoardFeedQueryDto,
    client: SearchClient | undefined,
    max: number,
  ): Promise<{ ids: string[]; copies: BoardCopies }> {
    const { rows, copies } = await this.orderedRows(query, client, new Date());
    const ids = rows.slice(0, max).map((row) => row.id);
    return {
      ids,
      copies: Object.fromEntries(
        ids.flatMap((id) => (copies[id] ? [[id, copies[id]]] : [])),
      ),
    };
  }

  /**
   * The base set of `query` filtered and in the board's order:
   * `relevance` keeps the order a search found its jobs in; without search
   * words it, and every other sort, is {@link BOARD_SORTS}. With the copies
   * merged into the base postings, how complete the base set is, its size,
   * and whether more jobs match than it holds.
   */
  private async orderedRows(
    query: JobBoardFeedQueryDto,
    client: SearchClient | undefined,
    now: Date,
  ): Promise<{
    rows: Array<BoardSortRow & { id: string; company: string }>;
    copies: BoardCopies;
    search: JobBoardSearchStateDto;
    capped: boolean;
    baseTotal: number;
  }> {
    const base = await this.baseOf(query, client, query.remote);
    const where = await this.where.resolve(base.ids, query, now);
    const rows = this.sorted(
      await this.prisma.jobPosting.findMany({
        where,
        select: {
          id: true,
          company: true,
          posted_at: true,
          first_seen_at: true,
        },
      }),
      query.sort === 'relevance' && base.searched ? base.ids : null,
      query.sort === 'posted' ? 'posted' : 'found',
    );
    return {
      rows,
      copies: base.copies,
      search: base.search,
      capped: base.capped,
      baseTotal: base.ids.length,
    };
  }

  /**
   * `GET job-board/feed/facets`: value counts over the whole base set (no
   * filters; postings with a description, as the feed lists), every match
   * tier counted as unscored, and how complete the base is. The base is
   * the feed's for the same `q`, `where` and `remote`, so a search joins
   * the feed's running calls.
   *
   * @param client - The visitor, for the job sites that need the end user
   */
  async getFacets(
    query: JobBoardFacetsQueryDto,
    client?: SearchClient,
  ): Promise<{
    facets: FeedFacetsResponseDto;
    search: JobBoardSearchStateDto;
  }> {
    const base = await this.baseOf(query, client, query.remote);
    const postings = await this.prisma.jobPosting.findMany({
      where: { id: { in: base.ids }, description: { not: '' } },
      select: {
        is_remote: true,
        employment_type: true,
        seniority: true,
        salary_min: true,
        salary_max: true,
        company: true,
        location: true,
        country: true,
        location_restrictions: true,
        remote_scope: true,
      },
    });
    return {
      facets: toFeedFacets(
        postings.map((posting) => ({ match_tier: null, posting })),
      ),
      search: base.search,
    };
  }

  /**
   * `GET job-board/salary-options`: the dashboard's options, the default
   * currency being the one of the first `where` country, else USD.
   *
   * @throws 400 `UNKNOWN_CURRENCY` for a currency with no exchange rate
   */
  getSalaryOptions(
    query: JobBoardSalaryOptionsQueryDto,
  ): Promise<SalaryOptionsResponseDto> {
    return this.salaryOptions.optionsFor(query.where?.[0], query);
  }

  /**
   * `GET job-board/postings/:postingId`: one posting with its full
   * description. 404 `JOB_NOT_FOUND` when it is missing, its source is not
   * a public-board source, or it has no description yet (a board job still
   * waiting for its text).
   */
  async getPosting(postingId: string): Promise<JobBoardPostingResponseDto> {
    const posting = await this.prisma.jobPosting.findUnique({
      where: { id: postingId },
    });
    if (
      !posting ||
      posting.description === '' ||
      !this.search.getPublicBoardSources().includes(posting.source)
    ) {
      throw jobNotFoundError();
    }
    const [item] = await this.toItems([posting], new Date(), false);
    return { item };
  }

  /**
   * The base set of a request: without search words the latest jobs;
   * with them what the public-board job sites found
   * ({@link JobSearchService.gather}): each word once per `where` country
   * (once with no country without one), `remote: true` passed on, waiting
   * at most {@link BOARD_BASE_MAX_ROWS} ids in the order they were found.
   * Capped when more jobs match than that: each read asks for one more
   * than it keeps.
   */
  private async baseOf(
    query: Pick<JobBoardFeedQueryDto, 'q' | 'where'>,
    client: SearchClient | undefined,
    remote?: boolean,
  ): Promise<BoardBase> {
    if (!query.q?.length) {
      const latest = await this.latestIds();
      return {
        ids: latest.ids,
        copies: latest.copies,
        search: SETTLED,
        searched: false,
        capped: latest.capped,
      };
    }
    const found = await this.search.gather(
      searchesPerLocation(query.q, { remote }, query.where ?? []),
      {
        waitMs: BOARD_SEARCH_WAIT_MS,
        client,
        maxIds: BOARD_BASE_MAX_ROWS + 1,
      },
    );
    return {
      ids: found.ids.slice(0, BOARD_BASE_MAX_ROWS),
      copies: found.copies,
      search: {
        pending: found.pending,
        degraded: found.degraded,
        unavailable: found.unavailable,
      },
      searched: true,
      capped: found.ids.length > BOARD_BASE_MAX_ROWS,
    };
  }

  /**
   * The latest jobs' ids in base order, read at most once per
   * {@link BOARD_LATEST_TTL_MS} per instance (a failed read is not kept).
   */
  private latestIds(): Promise<LatestIds> {
    const now = Date.now();
    if (!this.latest || this.latest.expiresAt <= now) {
      const ids = this.readLatest(new Date(now));
      this.latest = { expiresAt: now + BOARD_LATEST_TTL_MS, ids };
      ids.catch(() => {
        if (this.latest?.ids === ids) {
          this.latest = undefined;
        }
      });
    }
    return this.latest.ids;
  }

  /**
   * {@link latestJobsSql}, then cross-site duplicates dropped
   * ({@link DeduplicationService}): each kept listing maps back to its row
   * by source and id, with the rows merged into it ({@link mergedCopies}),
   * and the rows keep the read order. Only the first
   * {@link BOARD_BASE_MAX_ROWS} rows are kept; capped when the read
   * returned more (its one extra row), so more jobs match than it holds.
   */
  private async readLatest(now: Date): Promise<LatestIds> {
    const read = await this.prisma.$queryRaw<LatestRow[]>(
      latestJobsSql(
        this.search.getPublicBoardSources(),
        now,
        maxPostingAgeDays(),
      ),
    );
    const rows = read.slice(0, BOARD_BASE_MAX_ROWS);
    const indexByKey = new Map(
      rows.map((row, index) => [
        postingKey(row.source, row.external_id),
        index,
      ]),
    );
    const rowByKey = new Map(
      rows.map((row) => [postingKey(row.source, row.external_id), row]),
    );
    const kept = this.dedup
      .deduplicate(rows.map(dedupListing))
      .flatMap((listing) => {
        const index = indexByKey.get(postingKey(listing.source, listing.id));
        return index === undefined
          ? []
          : [{ index, copies: mergedCopies(listing, rows[index], rowByKey) }];
      })
      .sort((a, b) => a.index - b.index);
    const copies: BoardCopies = {};
    for (const { index, copies: merged } of kept) {
      if (merged.length > 0) {
        copies[rows[index].id] = merged;
      }
    }
    return {
      ids: kept.map(({ index }) => rows[index].id),
      copies,
      capped: read.length > BOARD_BASE_MAX_ROWS,
    };
  }

  /**
   * The filtered base rows in order: `order` (the base order of a search,
   * for `relevance`) when given, else {@link BOARD_SORTS}.
   */
  private sorted<T extends BoardSortRow & { company: string }>(
    rows: T[],
    order: readonly string[] | null,
    sort: keyof typeof BOARD_SORTS,
  ): T[] {
    if (order) {
      const rank = new Map(order.map((id, index) => [id, index]));
      return rows.sort(
        (a, b) =>
          (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
      );
    }
    return rows.sort(BOARD_SORTS[sort]);
  }

  /** The feed items of `ids`, in that order (a posting gone is skipped). */
  private async itemsOf(ids: string[], now: Date): Promise<FeedItemDto[]> {
    if (ids.length === 0) {
      return [];
    }
    const postings = await this.prisma.jobPosting.findMany({
      where: { id: { in: ids } },
    });
    const byId = new Map(postings.map((posting) => [posting.id, posting]));
    return this.toItems(
      ids.flatMap((id) => byId.get(id) ?? []),
      now,
      true,
    );
  }

  /** {@link toBoardFeedItem} of each posting: one seen and one cache read. */
  private async toItems(
    postings: JobPosting[],
    now: Date,
    snippet: boolean,
  ): Promise<FeedItemDto[]> {
    const [seen, requirements] = await Promise.all([
      boardSeenAt(
        this.prisma,
        postings.map((posting) => posting.id),
      ),
      this.jobCache.getByHashes(
        postings.map((posting) => posting.content_hash),
      ),
    ]);
    const ctx: BoardItemContext = {
      now,
      snippet,
      listingTerms: (source) => this.search.getListingTerms(source),
      requirements,
      boardSeenAt: seen,
    };
    return postings.map((posting) => toBoardFeedItem(posting, ctx));
  }
}
