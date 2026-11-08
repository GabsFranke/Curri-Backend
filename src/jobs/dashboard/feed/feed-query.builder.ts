import { Prisma } from '@prisma/client';
import type { JobPosting, UserJobState } from '@prisma/client';
import { unknownCurrencyError } from '../../dto/jobs-http-errors';
import { readStoredScore } from '../../dto/job.mappers';
import type { OutdatedReason } from '../../dto/job-match-score.dto';
import {
  type DefaultPostedWindow,
  postedWindow,
  postedWindowCondition,
  postedWindowSql,
  postingEligibility,
  postingFilterParts,
  termConditionsSql,
} from '../../shared/feed/posting-feed.query';
import { MATCH_SCORER_VERSION } from '../../shared/matching/match-judge.reply';
import { contentHashForUser } from '../core/custom-description.util';
import type { DatePosted } from '../../dto/job-search-filters.dto';
import {
  DAY_MS,
  DEFAULT_MAX_AGE_DAYS,
  MANUAL_POSTING_SOURCE,
  STALE_POSTED_DAYS,
} from '../../shared/postings/posting.constants';
import {
  DEFAULT_FEED_LIMIT,
  DEFAULT_FEED_SORT,
  FeedQueryDto,
  FeedSort,
  FeedView,
} from './dto/feed.dto';

export {
  feedStackKey,
  termPattern,
  termsPattern,
} from '../../shared/feed/posting-feed.query';

/** Who the feed is for and the instant every age rule is measured from. */
export interface FeedQueryContext {
  userId: string;
  now: Date;
  /**
   * The search run whose jobs view `all` shows (`last_run_id`): the user's
   * newest ({@link FeedWhereResolver}). Absent when the user never
   * searched: view `all` then shows every row.
   */
  searchRunId?: string;
  /**
   * Ids of the user's postings that match every free-text filter of the
   * request ({@link buildTermMatchQuery}); absent when it sets none.
   */
  termMatchIds?: readonly string[];
  /**
   * `salaryMin` converted to annual USD ({@link salaryMinInUsd}); the
   * request's `salaryMin` read as annual USD when absent.
   */
  salaryMinUsd?: number;
}

/** Largest Postgres integer, the type of the USD salary columns. */
const MAX_INT4 = 2_147_483_647;

/**
 * A feed salary filter's minimum in annual USD: `salaryMin` in
 * `salaryCurrency` (default USD) per `salaryPeriod` (default year), times
 * 12 for a month, times what one unit is worth in USD, rounded and capped
 * at {@link MAX_INT4} (no stored USD value is above 2,000,000, so the cap
 * keeps no posting a larger value would); undefined without a
 * `salaryMin`.
 *
 * @param usdPerUnitOf - USD per unit of a currency, null when it has none
 * @throws 400 `UNKNOWN_CURRENCY` when the currency has no exchange rate
 */
export function salaryMinInUsd(
  params: Pick<FeedQueryDto, 'salaryMin' | 'salaryCurrency' | 'salaryPeriod'>,
  usdPerUnitOf: (currency: string) => number | null,
): number | undefined {
  const currency = params.salaryCurrency ?? 'USD';
  const rate = usdPerUnitOf(currency);
  if (rate === null) {
    throw unknownCurrencyError(currency);
  }
  if (typeof params.salaryMin !== 'number') {
    return undefined;
  }
  const perYear = params.salaryPeriod === 'month' ? 12 : 1;
  return Math.min(Math.round(params.salaryMin * perYear * rate), MAX_INT4);
}

/** Prisma arguments of one feed page, plus the resolved paging. */
export interface FeedQuery {
  where: Prisma.UserJobStateWhereInput;
  orderBy: Prisma.UserJobStateOrderByWithRelationInput[];
  skip: number;
  take: number;
  page: number;
  limit: number;
}

/** `where` of the `saved`, `applied` and `hidden` feed badge counts. */
export interface FeedCountWheres {
  saved: Prisma.UserJobStateWhereInput;
  applied: Prisma.UserJobStateWhereInput;
  hidden: Prisma.UserJobStateWhereInput;
}

/** The state and posting columns the feed flags read. */
export type FeedFlagRow = Pick<
  UserJobState,
  | 'first_found_at'
  | 'seen_at'
  | 'hidden_at'
  | 'applied_at'
  | 'match_score'
  | 'match_scored_at'
  | 'match_profile_fingerprint'
  | 'match_content_hash'
  | 'custom_description'
> & {
  posting: Pick<
    JobPosting,
    | 'posted_at'
    | 'last_seen_at'
    | 'expires_at'
    | 'content_hash'
    | 'title'
    | 'company'
  >;
};

/**
 * Every Jobs For You list, facet and badge count leaves out the postings
 * the user pasted ({@link MANUAL_POSTING_SOURCE}): they belong to the New
 * CV page. A pasted posting's own detail and score still read by id.
 */
const NOT_PASTED = {
  posting: { source: { not: MANUAL_POSTING_SOURCE } },
} satisfies Prisma.UserJobStateWhereInput;

/**
 * Feed `where`, `orderBy` and paging for one request (filters contract 2.4).
 * Pure: no I/O, every age rule measured from `ctx.now`.
 *
 * - view: `all` = the jobs of the user's newest search run
 *   (`ctx.searchRunId`), neither hidden nor applied; `saved`, `applied`,
 *   `hidden` = that timestamp set, whatever search found the job (saved
 *   and applied postings stay in their views when hidden).
 * - `datePosted`: an explicit window keeps postings posted within it (no
 *   posted date is excluded); `any` is no limit. Absent: view `all` drops
 *   postings posted more than 60 days ago (no posted date is kept), other
 *   views have no limit.
 * - `hideStale` drops "may be closed" postings ({@link isStalePosting});
 *   `hideViewed` drops seen rows, in view `all` only. `hideApplied` has no
 *   effect: view `all` already leaves applied rows out.
 * - `eligibleCountries`, `excludeWorldwide` and `includeUnknownReach`: see
 *   {@link eligibilityCondition}.
 * - `remote` = `is_remote`; `employmentTypes` = `employment_type IN (...)`;
 *   `seniorities` = `seniority IN (...)`, an unclassified posting counting
 *   as `mid`; `maxYearsExperience` keeps `min_years_experience <= N` and
 *   null; `salaryMin` (converted to annual USD:
 *   `ctx.salaryMinUsd`) = `COALESCE(salary_max_usd, salary_min_usd) >=
 *   value`, a posting with no
 *   salary in USD (none listed, or not convertible) kept; `salaryRequired`
 *   = a min or max salary in any currency (so both together drop one that
 *   lists none); `sources` =
 *   `source IN (...)`; `matchTiers` = `match_tier IN (...)`, `unscored`
 *   being a null tier. An empty list is no filter.
 * - free-text lists: `posting_id IN ctx.termMatchIds` when set.
 * - sort: see {@link FEED_SORT_ORDERS}.
 */
export function buildFeedQuery(
  params: FeedQueryDto,
  ctx: FeedQueryContext,
): FeedQuery {
  const view = params.view ?? 'all';
  const page = params.page ?? 1;
  const limit = params.limit ?? DEFAULT_FEED_LIMIT;

  return {
    where: {
      auth0_user_id: ctx.userId,
      ...NOT_PASTED,
      AND: [
        viewCondition(view, ctx.searchRunId),
        ...datePostedConditions(params.datePosted, view, ctx.now),
        ...filterConditions(params, view, ctx),
      ],
    },
    orderBy: FEED_SORT_ORDERS[params.sort ?? DEFAULT_FEED_SORT](),
    skip: (page - 1) * limit,
    take: limit,
    page,
    limit,
  };
}

/**
 * Sort orders, each ending with the `id` tie-break so pages never overlap:
 * - `found`: `first_found_at desc, relevance_rank asc nulls last`
 * - `posted`: `posted_at desc nulls last, first_found_at desc`
 * - `match`: `match_overall desc nulls last, first_found_at desc`
 * - `relevance`: `last_found_at desc, relevance_rank asc nulls last`. Every
 *   row of one run shares `last_found_at`, so the latest run comes first, in
 *   provider order.
 */
export const FEED_SORT_ORDERS: Record<
  FeedSort,
  () => Prisma.UserJobStateOrderByWithRelationInput[]
> = {
  found: () => [
    { first_found_at: 'desc' },
    { relevance_rank: { sort: 'asc', nulls: 'last' } },
    { id: 'asc' },
  ],
  posted: () => [
    { posting: { posted_at: { sort: 'desc', nulls: 'last' } } },
    { first_found_at: 'desc' },
    { id: 'asc' },
  ],
  match: () => [
    { match_overall: { sort: 'desc', nulls: 'last' } },
    { first_found_at: 'desc' },
    { id: 'asc' },
  ],
  relevance: () => [
    { last_found_at: 'desc' },
    { relevance_rank: { sort: 'asc', nulls: 'last' } },
    { id: 'asc' },
  ],
};

/**
 * `where` of every row of the user's `view`, with no filter and no date
 * rule: the rows the facets count.
 *
 * @param searchRunId - see {@link FeedQueryContext.searchRunId}
 */
export function feedViewWhere(
  userId: string,
  view: FeedView,
  searchRunId?: string,
): Prisma.UserJobStateWhereInput {
  return {
    auth0_user_id: userId,
    ...NOT_PASTED,
    ...viewCondition(view, searchRunId),
  };
}

/**
 * `where` of the `new` badge count, the rows {@link isNewState} flags that
 * are still in the newest search run. Like every count it ignores the
 * request's view and filters. A row the run created and then took out of
 * itself (a copy of a job a better copy replaced while the run recorded its
 * results in several writes: `RunResultsWriter.recordSearchResults`) is
 * not counted.
 *
 * @param latestRunStartedAt - `started_at` of the user's newest search run
 * (the one view `all` shows); the count is 0 (no query) when there is none
 * or it has not started
 * @param latestRunId - that run's id
 */
export function newCountWhere(
  userId: string,
  latestRunStartedAt: Date,
  latestRunId: string,
): Prisma.UserJobStateWhereInput {
  return {
    auth0_user_id: userId,
    ...NOT_PASTED,
    last_run_id: latestRunId,
    first_found_at: { gte: latestRunStartedAt },
    seen_at: null,
    hidden_at: null,
    applied_at: null,
  };
}

/**
 * `where` of the `saved`, `applied` and `hidden` badge counts: the rows with
 * that timestamp set, ignoring the request's view and filters.
 */
export function feedCountWheres(userId: string): FeedCountWheres {
  return {
    saved: { auth0_user_id: userId, ...NOT_PASTED, saved_at: { not: null } },
    applied: {
      auth0_user_id: userId,
      ...NOT_PASTED,
      applied_at: { not: null },
    },
    hidden: { auth0_user_id: userId, ...NOT_PASTED, hidden_at: { not: null } },
  };
}

/**
 * "New" (D11): the posting entered the feed with the user's newest search
 * run (`first_found_at >= run.started_at`), was never opened and is
 * neither hidden nor applied (so it is in view `all`). False when there is
 * no such run or it has not started; while it runs, the jobs it has
 * recorded so far are.
 */
export function isNewState(
  row: Pick<
    FeedFlagRow,
    'first_found_at' | 'seen_at' | 'hidden_at' | 'applied_at'
  >,
  latestRunStartedAt: Date | null,
): boolean {
  return (
    latestRunStartedAt !== null &&
    row.first_found_at.getTime() >= latestRunStartedAt.getTime() &&
    row.seen_at === null &&
    row.hidden_at === null &&
    row.applied_at === null
  );
}

/**
 * "May be closed" (D12): posted more than {@link STALE_POSTED_DAYS} days ago,
 * or past the expiry date its provider set.
 */
export function isStalePosting(
  posting: Pick<FeedFlagRow['posting'], 'posted_at' | 'expires_at'>,
  now: Date,
): boolean {
  const postedBefore = daysBefore(now, STALE_POSTED_DAYS).getTime();
  return (
    (posting.posted_at !== null &&
      posting.posted_at.getTime() < postedBefore) ||
    (posting.expires_at !== null &&
      posting.expires_at.getTime() < now.getTime())
  );
}

/**
 * Who-can-apply filter (location contract 1.6) as a feed condition, or null
 * when the request sets neither field ({@link postingEligibility}).
 */
export function eligibilityCondition(
  countries: readonly string[] | undefined,
  excludeWorldwide: boolean | undefined,
  includeUnknownReach?: boolean,
): Prisma.UserJobStateWhereInput | null {
  const eligibility = postingEligibility(
    countries,
    excludeWorldwide,
    includeUnknownReach,
  );
  return eligibility ? { posting: eligibility } : null;
}

/** What {@link scoreOutdatedReason} compares a stored score with. */
export interface OutdatedContext {
  /** The user's current profile fingerprint (`ProfileFingerprintService`). */
  fingerprint: string;
}

/** The state and posting columns {@link scoreOutdatedReason} reads. */
export type OutdatedRow = Pick<
  UserJobState,
  | 'match_score'
  | 'match_scored_at'
  | 'match_profile_fingerprint'
  | 'match_content_hash'
  | 'match_scorer_version'
  | 'custom_description'
> & {
  posting: Pick<
    JobPosting,
    'title' | 'company' | 'content_hash' | 'source' | 'external_id'
  >;
};

/**
 * Why a stored score may be outdated (D13), or null when it is not (always
 * null without a score), in this order:
 * - `description`: the content scored changed, the posting's or the
 *   description the user pasted ({@link contentHashForUser}; pasting,
 *   changing or removing it counts); the `outdated` selection leaves it
 *   out, for the user to re-score from its card;
 * - `scorer`: made by an earlier scorer (`match_scorer_version` is not
 *   {@link MATCH_SCORER_VERSION}) or in an earlier format;
 * - `profile`: the profile fingerprint changed since.
 * Nothing re-scores by itself: the user re-scores an outdated job.
 */
export function scoreOutdatedReason(
  row: OutdatedRow,
  context: OutdatedContext,
): OutdatedReason | null {
  if (row.match_score === null || row.match_scored_at === null) {
    return null;
  }
  if (
    row.match_content_hash !==
    contentHashForUser(row.posting, row.custom_description)
  ) {
    return 'description';
  }
  const stored = readStoredScore(row.match_score);
  if (!stored || row.match_scorer_version !== MATCH_SCORER_VERSION) {
    return 'scorer';
  }
  if (row.match_profile_fingerprint !== context.fingerprint) {
    return 'profile';
  }
  return null;
}

/**
 * {@link viewCondition} as SQL on `user_job_states AS s`, so the term query
 * reads only the rows the feed query can keep.
 */
function viewSql(view: FeedView, searchRunId?: string): Prisma.Sql {
  switch (view) {
    case 'saved':
      return Prisma.sql`s.saved_at IS NOT NULL`;
    case 'applied':
      return Prisma.sql`s.applied_at IS NOT NULL`;
    case 'hidden':
      return Prisma.sql`s.hidden_at IS NOT NULL`;
    case 'all':
      return searchRunId === undefined
        ? Prisma.sql`s.hidden_at IS NULL AND s.applied_at IS NULL`
        : Prisma.sql`s.hidden_at IS NULL AND s.applied_at IS NULL AND s.last_run_id = ${searchRunId}`;
  }
}

/**
 * The ONE raw query resolving a feed request's free-text filters: the ids of
 * the user's postings (`user_job_states` of `userId` joined to
 * `job_postings`) that match ANY term of each include list and NO term of
 * each exclude list, case-insensitively and as whole words
 * ({@link termPattern}). Keyword lists search the title and the
 * description. The patterns are bound parameters, never interpolated.
 *
 * Only rows of the request's view that pass its date rule are scanned (the
 * same conditions {@link buildFeedQuery} applies, measured from `now`), so
 * the result intersected with the feed query is unchanged.
 *
 * @param searchRunId - see {@link FeedQueryContext.searchRunId}
 * @returns The query, or null when the request sets no free-text list
 */
export function buildTermMatchQuery(
  userId: string,
  params: FeedQueryDto,
  now: Date,
  searchRunId?: string,
): Prisma.Sql | null {
  const conditions = termConditionsSql(params, 'p');
  if (conditions.length === 0) {
    return null;
  }
  const view = params.view ?? 'all';
  const posted = postedWindow(params.datePosted, defaultWindowOf(view), now);
  if (posted) {
    conditions.unshift(postedWindowSql(posted, 'p'));
  }
  return Prisma.sql`
    SELECT s.posting_id
    FROM "user_content"."user_job_states" AS s
    JOIN "user_content"."job_postings" AS p ON p.id = s.posting_id
    WHERE s.auth0_user_id = ${userId}
      AND ${viewSql(view, searchRunId)}
      AND ${Prisma.join(conditions, ' AND ')}
  `;
}

function viewCondition(
  view: FeedView,
  searchRunId?: string,
): Prisma.UserJobStateWhereInput {
  switch (view) {
    case 'saved':
      return { saved_at: { not: null } };
    case 'applied':
      return { applied_at: { not: null } };
    case 'hidden':
      return { hidden_at: { not: null } };
    case 'all':
      return searchRunId === undefined
        ? { hidden_at: null, applied_at: null }
        : { hidden_at: null, applied_at: null, last_run_id: searchRunId };
  }
}

/**
 * The posted-date rule of a request without `datePosted`: view `all` drops
 * postings posted more than 60 days ago and keeps undated ones; other views
 * set no rule.
 */
function defaultWindowOf(view: FeedView): DefaultPostedWindow | null {
  return view === 'all'
    ? { days: DEFAULT_MAX_AGE_DAYS, keepUndated: true }
    : null;
}

function datePostedConditions(
  datePosted: DatePosted | undefined,
  view: FeedView,
  now: Date,
): Prisma.UserJobStateWhereInput[] {
  const posted = postedWindow(datePosted, defaultWindowOf(view), now);
  return posted ? [{ posting: postedWindowCondition(posted) }] : [];
}

/**
 * The posting conditions of {@link postingFilterParts}, each as its own
 * `posting` condition, with the user conditions in their places:
 * `hideViewed` after `hideStale`, `matchTiers` after `sources`, the
 * free-text ids last.
 */
function filterConditions(
  params: FeedQueryDto,
  view: FeedView,
  ctx: FeedQueryContext,
): Prisma.UserJobStateWhereInput[] {
  const parts = postingFilterParts(params, ctx);
  const conditions: Prisma.UserJobStateWhereInput[] = [];
  const posting = (part: Prisma.JobPostingWhereInput | undefined): void => {
    if (part) {
      conditions.push({ posting: part });
    }
  };
  posting(parts.notStale);
  if (view === 'all' && params.hideViewed === true) {
    conditions.push({ seen_at: null });
  }
  posting(parts.remote);
  posting(parts.employmentTypes);
  posting(parts.seniorities);
  posting(parts.maxYears);
  posting(parts.salaryMin);
  posting(parts.salaryRequired);
  posting(parts.sources);
  if (params.matchTiers?.length) {
    conditions.push(matchTierCondition(params.matchTiers));
  }
  posting(parts.eligibility);
  if (ctx.termMatchIds) {
    conditions.push({ posting_id: { in: [...ctx.termMatchIds] } });
  }
  return conditions;
}

/** `match_tier IN (...)`, or null too when `unscored` is listed. */
function matchTierCondition(
  matchTiers: NonNullable<FeedQueryDto['matchTiers']>,
): Prisma.UserJobStateWhereInput {
  const tiers = unique(matchTiers).filter((tier) => tier !== 'unscored');
  if (!matchTiers.includes('unscored')) {
    return { match_tier: { in: tiers } };
  }
  return tiers.length > 0
    ? { OR: [{ match_tier: { in: tiers } }, { match_tier: null }] }
    : { match_tier: null };
}

function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}
