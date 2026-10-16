import { BadRequestException, Injectable } from '@nestjs/common';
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
import type { ProviderListingTerms } from '../interfaces/job-provider.interface';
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
import { postingKey } from '../shared/postings/posting.mapper';
import {
  DAY_MS,
  maxPostingAgeDays,
} from '../shared/postings/posting.constants';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import { JobSearchService } from '../shared/services/job-search.service';
import type { CachedJobRequirements } from '../shared/types/job-requirements.types';
import type { JobListing, RemoteScope } from '../types/job.types';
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

/** The search state of an answer with nothing left to ask. */
const SETTLED: JobBoardSearchStateDto = {
  pending: false,
  degraded: false,
  unavailable: false,
};

/** The columns of the latest-jobs read: what deduplication compares. */
export type LatestRow = Pick<
  JobPosting,
  | 'id'
  | 'source'
  | 'external_id'
  | 'url'
  | 'title'
  | 'company'
  | 'is_remote'
  | 'remote_scope'
  | 'location_restrictions'
>;

/**
 * The latest jobs, one raw read newest first (`job_postings_latest_idx`,
 * walked in order with no sort): postings of `sources` with a description
 * (a board job still waiting for its text never shows; an excerpt does),
 * not expired, posted within `maxAgeDays` days (an undated one counted from
 * its first-seen date, the same expression as the order) and seen within
 * the seen rule's window ({@link seenSinceSql}), at most
 * {@link BOARD_BASE_MAX_ROWS}. Timestamps follow the house rules: the
 * columns hold UTC without a time zone.
 */
export function latestJobsSql(
  sources: readonly string[],
  now: Date,
  maxAgeDays: number,
): Prisma.Sql {
  const ageCutoff = new Date(now.getTime() - maxAgeDays * DAY_MS);
  return Prisma.sql`
    SELECT p.id, p.source, p.external_id, p.url, p.title, p.company,
           p.is_remote, p.remote_scope, p.location_restrictions
    FROM "user_content"."job_postings" p
    WHERE p.source = ANY(${[...sources]}::text[])
      AND p.description <> ''
      AND (p.expires_at IS NULL OR p.expires_at > now())
      AND coalesce(p.posted_at, p.first_seen_at) >= (${ageCutoff}::timestamptz AT TIME ZONE 'UTC')
      AND ${seenSinceSql('p', unseenSince(now))}
    ORDER BY coalesce(p.posted_at, p.first_seen_at) DESC, p.id
    LIMIT ${BOARD_BASE_MAX_ROWS}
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

/** A base set: posting ids in base order, and how complete it is. */
interface BoardBase {
  ids: string[];
  search: JobBoardSearchStateDto;
  /** true for a search's jobs: `relevance` keeps the base order. */
  searched: boolean;
}

/**
 * The public job board over the whole catalog (`job_postings`), for
 * visitors with no account: the latest jobs, with the dashboard's posting
 * filters, sorts and company stacks applied over a base set of at most
 * {@link BOARD_BASE_MAX_ROWS} postings. Only the public-board sources
 * (`JobSearchService.getPublicBoardSources`) ever show. Database reads
 * only: no provider or model call.
 */
@Injectable()
export class JobBoardFeedService {
  /** The latest jobs of this instance, while fresh. */
  private latest?: { expiresAt: number; ids: Promise<string[]> };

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
   * past the end has no items and `hasMore: false`.
   *
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   */
  async getFeed(query: JobBoardFeedQueryDto): Promise<JobBoardFeedResponseDto> {
    const now = new Date();
    const base = await this.baseOf(query);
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

    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_FEED_LIMIT;
    const skip = (page - 1) * limit;
    const paging = { page, limit, search: base.search };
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
   * `GET job-board/feed/facets`: value counts over the whole base set (no
   * filters), every match tier counted as unscored.
   */
  async getFacets(
    query: JobBoardFacetsQueryDto,
  ): Promise<FeedFacetsResponseDto> {
    const base = await this.baseOf(query);
    const postings = await this.prisma.jobPosting.findMany({
      where: { id: { in: base.ids } },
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
    return toFeedFacets(
      postings.map((posting) => ({ match_tier: null, posting })),
    );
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
   * The base set of a request: the latest jobs.
   *
   * @throws 400 for search words, which this endpoint does not run yet
   */
  private async baseOf(
    query: Pick<JobBoardFeedQueryDto, 'q'>,
  ): Promise<BoardBase> {
    if (query.q?.length) {
      throw new BadRequestException('Searching by words is not available yet.');
    }
    return { ids: await this.latestIds(), search: SETTLED, searched: false };
  }

  /**
   * The latest jobs' ids in base order, read at most once per
   * {@link BOARD_LATEST_TTL_MS} per instance (a failed read is not kept).
   */
  private latestIds(): Promise<string[]> {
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
   * by source and id, and the rows keep the read order.
   */
  private async readLatest(now: Date): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<LatestRow[]>(
      latestJobsSql(
        this.search.getPublicBoardSources(),
        now,
        maxPostingAgeDays(),
      ),
    );
    const indexByKey = new Map(
      rows.map((row, index) => [
        postingKey(row.source, row.external_id),
        index,
      ]),
    );
    return this.dedup
      .deduplicate(rows.map(latestListing))
      .map((listing) => indexByKey.get(postingKey(listing.source, listing.id)))
      .filter((index): index is number => index !== undefined)
      .sort((a, b) => a - b)
      .map((index) => rows[index].id);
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

/**
 * A latest-jobs row as the listing deduplication compares: its source, id,
 * link, title, company and reach. The fields deduplication never reads are
 * left empty.
 */
function latestListing(row: LatestRow): JobListing {
  return {
    id: row.external_id,
    source: row.source,
    url: row.url,
    title: row.title,
    company: row.company,
    isRemote: row.is_remote,
    remoteScope: (row.remote_scope ?? undefined) as RemoteScope | undefined,
    locationRestrictions: row.location_restrictions,
    description: '',
    location: '',
    postedDate: new Date(0),
  };
}
