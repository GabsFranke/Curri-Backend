import { Injectable } from '@nestjs/common';
import type { JobPosting, UserJobState } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  postingToJobListingDto,
  stateMatchToDto,
  toJobStateDto,
} from '../../dto/job.mappers';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import type { ProviderListingTerms } from '../../interfaces/job-provider.interface';
import { isCountryCode } from '../../shared/countries/countries.util';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import {
  EMPLOYMENT_TYPES,
  MATCH_TIERS,
} from '../../dto/job-search-filters.dto';
import { SENIORITIES } from '../../types/job-search.types';
import {
  FeedFacetsResponseDto,
  FeedFacetValueDto,
  FeedItemDto,
  FeedQueryDto,
  FeedResponseDto,
  FeedView,
  MAX_FACET_VALUES,
  PostingDetailResponseDto,
} from './dto/feed.dto';
import {
  buildFeedQuery,
  buildTermMatchQuery,
  feedCountWheres,
  feedViewWhere,
  isNewState,
  isScoreOutdated,
  isStalePosting,
  newCountWhere,
  salaryMinInUsd,
} from './feed-query.builder';
import { JobsStatusService } from './jobs-status.service';

/** A `user_job_states` row with its posting. */
export type FeedRow = UserJobState & { posting: JobPosting };

/** The state and posting columns {@link toFeedFacets} reads. */
export type FacetRow = Pick<UserJobState, 'match_tier'> & {
  posting: Pick<
    JobPosting,
    | 'is_remote'
    | 'employment_type'
    | 'seniority'
    | 'salary_min'
    | 'salary_max'
    | 'company'
    | 'location'
    | 'country'
    | 'location_restrictions'
    | 'remote_scope'
  >;
};

/** Locations the facets leave out (compared trimmed and lowercased). */
const UNINFORMATIVE_LOCATIONS = new Set([
  '',
  'remote',
  'location not specified',
]);

/** Per-request inputs of {@link toFeedItem}. */
export interface FeedItemContext {
  now: Date;
  /** `started_at` of the latest completed or partial run, null when none. */
  latestRunStartedAt: Date | null;
  /** The user's current profile fingerprint. */
  fingerprint: string;
  /** Ids among the rows' `tailored_cv_id` that are still CVs of the user. */
  existingCvIds: ReadonlySet<string>;
  /** true = description snippet (feed), false = full text (detail). */
  snippet: boolean;
  /** Listing terms of a posting source (`ProviderRegistry.getListingTerms`). */
  listingTerms: (source: string) => ProviderListingTerms;
}

/**
 * Reads the user's feed and posting detail (contract 3.3/3.4). Database reads
 * only: no provider or model call (D3).
 */
@Injectable()
export class JobFeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fingerprints: ProfileFingerprintService,
    private readonly status: JobsStatusService,
    private readonly providers: ProviderRegistry,
    private readonly rates: ExchangeRatesService,
  ) {}

  /**
   * `GET feed`: one page of the view, filtered and sorted in SQL, with the
   * badge counts (independent of view and filters). A page past the end
   * returns no items and `hasMore: false`.
   *
   * Free-text filters are resolved first by one raw query
   * ({@link buildTermMatchQuery}), made only when the request sets one.
   * The salary minimum is converted to annual USD first
   * ({@link salaryMinInUsd}): 400 `UNKNOWN_CURRENCY` for a currency with
   * no exchange rate.
   */
  async getFeed(userId: string, query: FeedQueryDto): Promise<FeedResponseDto> {
    const now = new Date();
    let salaryMinUsd: number | undefined;
    if (
      query.salaryCurrency !== undefined ||
      typeof query.salaryMin === 'number'
    ) {
      const rate = await this.rates.rateFor(query.salaryCurrency ?? 'USD');
      salaryMinUsd = salaryMinInUsd(query, () => rate);
    }
    const termMatchIds = await this.termMatchIds(userId, query, now);
    const feed = buildFeedQuery(query, {
      userId,
      now,
      termMatchIds,
      salaryMinUsd,
    });
    const counts = feedCountWheres(userId);

    const [rows, total, saved, applied, hidden, latestRun, fingerprint] =
      await Promise.all([
        this.prisma.userJobState.findMany({
          where: feed.where,
          orderBy: feed.orderBy,
          skip: feed.skip,
          take: feed.take,
          include: { posting: true },
        }),
        this.prisma.userJobState.count({ where: feed.where }),
        this.prisma.userJobState.count({ where: counts.saved }),
        this.prisma.userJobState.count({ where: counts.applied }),
        this.prisma.userJobState.count({ where: counts.hidden }),
        this.status.latestCompletedRun(userId),
        this.fingerprints.compute(userId),
      ]);

    const latestRunStartedAt = latestRun?.started_at ?? null;
    const [newCount, existingCvIds] = await Promise.all([
      latestRunStartedAt
        ? this.prisma.userJobState.count({
            where: newCountWhere(userId, latestRunStartedAt),
          })
        : 0,
      this.existingCvIds(userId, rows),
    ]);

    const context: FeedItemContext = {
      now,
      latestRunStartedAt,
      fingerprint,
      existingCvIds,
      snippet: true,
      listingTerms: (source) => this.providers.getListingTerms(source),
    };
    return {
      items: rows.map((row) => toFeedItem(row, context)),
      total,
      page: feed.page,
      limit: feed.limit,
      hasMore: feed.skip + rows.length < total,
      counts: { new: newCount, saved, applied, hidden },
    };
  }

  /**
   * `GET feed/facets`: value counts over every row of `view` (only the view
   * condition: no filters, no date rule), for the filter dialog. One read of
   * the view's rows; feeds are capped near 2000 rows per user.
   */
  async getFacets(
    userId: string,
    view: FeedView = 'all',
  ): Promise<FeedFacetsResponseDto> {
    const rows = await this.prisma.userJobState.findMany({
      where: feedViewWhere(userId, view),
      select: {
        match_tier: true,
        posting: {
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
        },
      },
    });
    return toFeedFacets(rows);
  }

  /**
   * `GET postings/:postingId`: one posting of the user's feed with the full
   * description, and the description the user pasted for it (null when
   * none). 404 `JOB_NOT_FOUND` when the user has no state row for it.
   * Reading does not mark it seen (`POST postings/:postingId/seen` does).
   */
  async getDetail(
    userId: string,
    postingId: string,
  ): Promise<PostingDetailResponseDto> {
    const now = new Date();
    const [row, latestRun, fingerprint] = await Promise.all([
      this.prisma.userJobState.findUnique({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: userId,
            posting_id: postingId,
          },
        },
        include: { posting: true },
      }),
      this.status.latestCompletedRun(userId),
      this.fingerprints.compute(userId),
    ]);
    if (!row) {
      throw jobNotFoundError();
    }

    const existingCvIds = await this.existingCvIds(userId, [row]);
    return {
      item: toFeedItem(row, {
        now,
        latestRunStartedAt: latestRun?.started_at ?? null,
        fingerprint,
        existingCvIds,
        snippet: false,
        listingTerms: (source) => this.providers.getListingTerms(source),
      }),
      customDescription: row.custom_description,
    };
  }

  /**
   * Ids of the user's postings matching every free-text filter of `query`;
   * undefined (no query made) when it sets none.
   */
  private async termMatchIds(
    userId: string,
    query: FeedQueryDto,
    now: Date,
  ): Promise<string[] | undefined> {
    const sql = buildTermMatchQuery(userId, query, now);
    if (!sql) {
      return undefined;
    }
    const rows =
      await this.prisma.$queryRaw<Array<{ posting_id: string }>>(sql);
    return rows.map((row) => row.posting_id);
  }

  /** The rows' `tailored_cv_id` values that still name a CV of the user. */
  private async existingCvIds(
    userId: string,
    rows: Array<Pick<UserJobState, 'tailored_cv_id'>>,
  ): Promise<Set<string>> {
    const ids = [
      ...new Set(
        rows
          .map((row) => row.tailored_cv_id)
          .filter((id): id is string => id !== null),
      ),
    ];
    if (ids.length === 0) {
      return new Set();
    }
    const cvs = await this.prisma.cvMetadata.findMany({
      where: { id: { in: ids }, auth0_user_id: userId },
      select: { id: true },
    });
    return new Set(cvs.map((cv) => cv.id));
  }
}

/**
 * Facet counts of a view's rows (filters contract 2.5). Every employment
 * type, seniority and match tier key is present (0 allowed): an
 * unclassified posting counts as `mid`, a row without a stored tier as
 * `unscored`, and an unknown employment type in none. `companies` and
 * `locations` are the top {@link MAX_FACET_VALUES} values by count desc,
 * then value asc; a blank company and a blank, "Remote" or "Location not
 * specified" location are left out.
 *
 * Reach (location contract 1.6): `countries` counts, per valid ISO code,
 * the remote postings restricted to it plus the on-site postings in it (top
 * {@link MAX_FACET_VALUES} likewise); `worldwide` and `reachUnknown` count
 * the remote postings of those scopes.
 */
export function toFeedFacets(rows: FacetRow[]): FeedFacetsResponseDto {
  const facets: Omit<
    FeedFacetsResponseDto,
    'companies' | 'locations' | 'countries'
  > = {
    total: rows.length,
    workplace: { remote: 0, onsite: 0 },
    employmentTypes: { FULLTIME: 0, PARTTIME: 0, CONTRACTOR: 0, INTERN: 0 },
    seniorities: {
      intern: 0,
      entry: 0,
      mid: 0,
      senior: 0,
      lead: 0,
      director: 0,
    },
    withSalary: 0,
    matchTiers: { strong: 0, moderate: 0, weak: 0, unscored: 0 },
    worldwide: 0,
    reachUnknown: 0,
  };
  const companies = new Map<string, number>();
  const locations = new Map<string, number>();
  const countries = new Map<string, number>();
  const countCountry = (code: string | null): void => {
    if (isCountryCode(code)) {
      countries.set(code, (countries.get(code) ?? 0) + 1);
    }
  };

  for (const { match_tier: tier, posting } of rows) {
    facets.workplace[posting.is_remote ? 'remote' : 'onsite'] += 1;
    const type = EMPLOYMENT_TYPES.find(
      (known) => known === posting.employment_type,
    );
    if (type) {
      facets.employmentTypes[type] += 1;
    }
    const seniority =
      SENIORITIES.find((known) => known === posting.seniority) ?? 'mid';
    facets.seniorities[seniority] += 1;
    if (posting.salary_min !== null || posting.salary_max !== null) {
      facets.withSalary += 1;
    }
    const matchTier =
      tier === null ? 'unscored' : MATCH_TIERS.find((known) => known === tier);
    if (matchTier) {
      facets.matchTiers[matchTier] += 1;
    }
    if (posting.company.trim() !== '') {
      companies.set(posting.company, (companies.get(posting.company) ?? 0) + 1);
    }
    if (!UNINFORMATIVE_LOCATIONS.has(posting.location.trim().toLowerCase())) {
      locations.set(
        posting.location,
        (locations.get(posting.location) ?? 0) + 1,
      );
    }
    if (posting.remote_scope === 'worldwide') {
      facets.worldwide += 1;
    } else if (posting.remote_scope === 'unknown') {
      facets.reachUnknown += 1;
    } else if (posting.remote_scope === 'restricted') {
      new Set(posting.location_restrictions).forEach(countCountry);
    } else if (posting.remote_scope === null) {
      countCountry(posting.country);
    }
  }

  return {
    ...facets,
    companies: topFacetValues(companies),
    locations: topFacetValues(locations),
    countries: topFacetValues(countries),
  };
}

function topFacetValues(counts: Map<string, number>): FeedFacetValueDto[] {
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) =>
      a.count !== b.count
        ? b.count - a.count
        : a.value < b.value
          ? -1
          : a.value > b.value
            ? 1
            : 0,
    )
    .slice(0, MAX_FACET_VALUES);
}

/** A state row with its posting as a wire `FeedItem` (contract 3.1). */
export function toFeedItem(row: FeedRow, ctx: FeedItemContext): FeedItemDto {
  const match = stateMatchToDto(row);
  return {
    postingId: row.posting_id,
    job: postingToJobListingDto(row.posting, {
      snippet: ctx.snippet,
      terms: ctx.listingTerms(row.posting.source),
    }),
    state: toJobStateDto(
      row,
      row.tailored_cv_id !== null && ctx.existingCvIds.has(row.tailored_cv_id),
    ),
    isNew: isNewState(row, ctx.latestRunStartedAt),
    isStale: isStalePosting(row.posting, ctx.now),
    providerLastSeenAt: row.posting.last_seen_at.toISOString(),
    match,
    scoreOutdated: match !== null && isScoreOutdated(row, ctx.fingerprint),
    requirements: null,
    scoring: null,
    scoringRunId: null,
  };
}
