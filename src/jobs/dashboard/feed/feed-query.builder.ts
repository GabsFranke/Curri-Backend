import { Prisma } from '@prisma/client';
import type { JobPosting, UserJobState } from '@prisma/client';
import { DATE_POSTED_DAYS } from '../../dto/job-search-filters.dto';
import { unknownCurrencyError } from '../../dto/jobs-http-errors';
import { readStoredScore } from '../../dto/job.mappers';
import type { OutdatedReason } from '../../dto/job-match-score.dto';
import { MATCH_SCORER_VERSION } from '../../shared/matching/score-v3.util';
import { contentHashForUser } from '../core/custom-description.util';
import type {
  DatePosted,
  FilterTermList,
} from '../../dto/job-search-filters.dto';
import {
  DAY_MS,
  DEFAULT_MAX_AGE_DAYS,
  STALE_POSTED_DAYS,
  STALE_UNSEEN_DAYS,
} from '../../shared/postings/posting.constants';
import {
  DEFAULT_FEED_LIMIT,
  DEFAULT_FEED_SORT,
  FeedQueryDto,
  FeedSort,
  FeedView,
} from './dto/feed.dto';

/** Who the feed is for and the instant every age rule is measured from. */
export interface FeedQueryContext {
  userId: string;
  now: Date;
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
 * Feed `where`, `orderBy` and paging for one request (filters contract 2.4).
 * Pure: no I/O, every age rule measured from `ctx.now`.
 *
 * - view: `all` = not hidden; `saved`, `applied`, `hidden` = that timestamp
 *   set (saved and applied postings stay in their views when hidden).
 * - `datePosted`: an explicit window keeps postings posted within it (no
 *   posted date is excluded); `any` is no limit. Absent: view `all` drops
 *   postings posted more than 60 days ago (no posted date is kept), other
 *   views have no limit.
 * - `hideStale` drops "may be closed" postings ({@link isStalePosting});
 *   `hideViewed` and `hideApplied` drop seen and applied rows, in view `all`
 *   only.
 * - `eligibleCountries` and `excludeWorldwide`: see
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
      AND: [
        viewCondition(view),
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
 */
export function feedViewWhere(
  userId: string,
  view: FeedView,
): Prisma.UserJobStateWhereInput {
  return { auth0_user_id: userId, ...viewCondition(view) };
}

/**
 * `where` of the `new` badge count, the rows {@link isNewState} flags. Like
 * every count it ignores the request's view and filters.
 *
 * @param latestRunStartedAt - `started_at` of the user's latest completed or
 * partial search run; the count is 0 (no query) when there is none
 */
export function newCountWhere(
  userId: string,
  latestRunStartedAt: Date,
): Prisma.UserJobStateWhereInput {
  return {
    auth0_user_id: userId,
    first_found_at: { gte: latestRunStartedAt },
    seen_at: null,
    hidden_at: null,
  };
}

/**
 * `where` of the `saved`, `applied` and `hidden` badge counts: the rows with
 * that timestamp set, ignoring the request's view and filters.
 */
export function feedCountWheres(userId: string): FeedCountWheres {
  return {
    saved: { auth0_user_id: userId, saved_at: { not: null } },
    applied: { auth0_user_id: userId, applied_at: { not: null } },
    hidden: { auth0_user_id: userId, hidden_at: { not: null } },
  };
}

/**
 * "New" (D11): the posting entered the feed with the latest completed or
 * partial run (`first_found_at >= run.started_at`), was never opened and is
 * not hidden. False when there is no such run.
 */
export function isNewState(
  row: Pick<FeedFlagRow, 'first_found_at' | 'seen_at' | 'hidden_at'>,
  latestRunStartedAt: Date | null,
): boolean {
  return (
    latestRunStartedAt !== null &&
    row.first_found_at.getTime() >= latestRunStartedAt.getTime() &&
    row.seen_at === null &&
    row.hidden_at === null
  );
}

/**
 * "May be closed" (D12): posted more than {@link STALE_POSTED_DAYS} days ago,
 * not returned by any provider for {@link STALE_UNSEEN_DAYS} days, or past
 * the expiry date its provider set.
 */
export function isStalePosting(
  posting: Pick<
    FeedFlagRow['posting'],
    'posted_at' | 'last_seen_at' | 'expires_at'
  >,
  now: Date,
): boolean {
  const postedBefore = daysBefore(now, STALE_POSTED_DAYS).getTime();
  const seenBefore = daysBefore(now, STALE_UNSEEN_DAYS).getTime();
  return (
    (posting.posted_at !== null &&
      posting.posted_at.getTime() < postedBefore) ||
    posting.last_seen_at.getTime() < seenBefore ||
    (posting.expires_at !== null &&
      posting.expires_at.getTime() < now.getTime())
  );
}

/**
 * Who-can-apply filter (location contract 1.6), or null when the request
 * sets neither field. With `countries`, a posting matches when it is remote
 * and restricted to any of them, remote and open worldwide (unless
 * `excludeWorldwide`), or on-site in any of them; a remote posting whose
 * reach is unknown never matches. `excludeWorldwide` alone only drops
 * remote postings open worldwide.
 */
export function eligibilityCondition(
  countries: readonly string[] | undefined,
  excludeWorldwide: boolean | undefined,
): Prisma.UserJobStateWhereInput | null {
  if (countries?.length) {
    const codes = unique(countries);
    return {
      posting: {
        OR: [
          {
            remote_scope: 'restricted',
            location_restrictions: { hasSome: codes },
          },
          ...(excludeWorldwide === true ? [] : [{ remote_scope: 'worldwide' }]),
          { remote_scope: null, country: { in: codes } },
        ],
      },
    };
  }
  if (excludeWorldwide === true) {
    // Spelled out: `not: 'worldwide'` alone would also drop null scopes.
    return {
      posting: {
        OR: [{ remote_scope: null }, { remote_scope: { not: 'worldwide' } }],
      },
    };
  }
  return null;
}

/** What {@link scoreOutdatedReason} compares a stored score with. */
export interface OutdatedContext {
  /** The user's current profile fingerprint (`ProfileFingerprintService`). */
  fingerprint: string;
  /** The user has a done profile reading. */
  hasReading: boolean;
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
    'title' | 'company' | 'description' | 'content_hash'
  >;
};

/**
 * Why a stored score may be outdated (D13), or null when it is not (always
 * null without a score), in this order:
 * - `description`: the content scored changed, the posting's or the
 *   description the user pasted ({@link contentHashForUser}; pasting,
 *   changing or removing it counts); refreshing it needs the user;
 * - `scorer`: made by an older scorer (`match_scorer_version` is not
 *   {@link MATCH_SCORER_VERSION}) or in the old format; refreshed for free;
 * - `profile`: the profile fingerprint changed since, or the score was made
 *   from the Skills section only and a profile reading now exists.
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
  if (
    row.match_profile_fingerprint !== context.fingerprint ||
    (stored.basedOnSkillsOnly && context.hasReading)
  ) {
    return 'profile';
  }
  return null;
}

/**
 * Whether refreshing the stored score is free: {@link scoreOutdatedReason}
 * says `scorer` (an older scorer or the old format, on content that has
 * not changed), which does not depend on the profile. A platform upgrade.
 */
export function outdatedByScorer(
  row: Omit<OutdatedRow, 'match_profile_fingerprint'>,
): boolean {
  return (
    scoreOutdatedReason(
      { ...row, match_profile_fingerprint: null },
      { fingerprint: '', hasReading: false },
    ) === 'scorer'
  );
}

/**
 * Free-text filter lists and how each matches (contract D9): the posting
 * columns it searches and whether a posting must match ANY term (include)
 * or NO term (exclude).
 */
const TERM_LIST_RULES: ReadonlyArray<
  [list: FilterTermList, columns: Prisma.Sql[], include: boolean]
> = [
  ['titleIncludes', [Prisma.sql`p.title`], true],
  ['titleExcludes', [Prisma.sql`p.title`], false],
  ['keywordIncludes', [Prisma.sql`p.title`, Prisma.sql`p.description`], true],
  ['keywordExcludes', [Prisma.sql`p.title`, Prisma.sql`p.description`], false],
  ['companies', [Prisma.sql`p.company`], true],
  ['excludeCompanies', [Prisma.sql`p.company`], false],
  ['locations', [Prisma.sql`p.location`], true],
];

/** ASCII punctuation and symbols, every regex metacharacter among them. */
const ASCII_PUNCTUATION = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g;

/** A letter or digit (any script) at the start or at the end. */
const STARTS_ALNUM = /^[\p{L}\p{N}]/u;
const ENDS_ALNUM = /[\p{L}\p{N}]$/u;

/**
 * Postgres regex (ARE, used with `~*`) matching `term` as a whole word: the
 * term with every ASCII punctuation char backslash-escaped (so `.`, `+`,
 * `(`, `\`, `%` and `_` match literally) and each space matching any
 * whitespace run, with `(^|[^[:alnum:]])` before it only when it starts with
 * a letter or digit and `([^[:alnum:]]|$)` after it only when it ends with
 * one. So "Java" does not match "JavaScript" and ".net" matches "ASP.NET".
 */
export function termPattern(term: string): string {
  const escaped = term
    .replace(ASCII_PUNCTUATION, '\\$&')
    .replace(/ /g, '[[:space:]]+');
  const before = STARTS_ALNUM.test(term) ? '(^|[^[:alnum:]])' : '';
  const after = ENDS_ALNUM.test(term) ? '([^[:alnum:]]|$)' : '';
  return `${before}${escaped}${after}`;
}

/**
 * One pattern matching ANY of `terms`: the {@link termPattern} of each term
 * as an alternative. One regex per list rather than per term keeps the
 * Postgres compiled-regex cache (32 entries) from thrashing across rows.
 */
export function termsPattern(terms: readonly string[]): string {
  return terms.map((term) => `(${termPattern(term)})`).join('|');
}

/**
 * {@link viewCondition} as SQL on `user_job_states AS s`, so the term query
 * reads only the rows the feed query can keep.
 */
const VIEW_SQL: Record<FeedView, Prisma.Sql> = {
  all: Prisma.sql`s.hidden_at IS NULL`,
  saved: Prisma.sql`s.saved_at IS NOT NULL`,
  applied: Prisma.sql`s.applied_at IS NOT NULL`,
  hidden: Prisma.sql`s.hidden_at IS NOT NULL`,
};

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
 * @returns The query, or null when the request sets no free-text list
 */
export function buildTermMatchQuery(
  userId: string,
  params: FeedQueryDto,
  now: Date,
): Prisma.Sql | null {
  const conditions: Prisma.Sql[] = [];
  for (const [list, columns, include] of TERM_LIST_RULES) {
    const terms = params[list];
    if (!terms?.length) {
      continue;
    }
    const pattern = termsPattern(terms);
    const anyColumn = Prisma.join(
      columns.map((column) => Prisma.sql`${column} ~* ${pattern}`),
      ' OR ',
    );
    conditions.push(
      include ? Prisma.sql`(${anyColumn})` : Prisma.sql`NOT (${anyColumn})`,
    );
  }
  if (conditions.length === 0) {
    return null;
  }
  const view = params.view ?? 'all';
  const posted = postedWindow(params.datePosted, view, now);
  if (posted) {
    // Prisma binds a Date as timestamptz; the column holds UTC timestamps.
    const since = Prisma.sql`${posted.since}::timestamptz AT TIME ZONE 'UTC'`;
    conditions.unshift(
      posted.keepUndated
        ? Prisma.sql`(p.posted_at IS NULL OR p.posted_at >= ${since})`
        : Prisma.sql`p.posted_at >= ${since}`,
    );
  }
  return Prisma.sql`
    SELECT s.posting_id
    FROM "user_content"."user_job_states" AS s
    JOIN "user_content"."job_postings" AS p ON p.id = s.posting_id
    WHERE s.auth0_user_id = ${userId}
      AND ${VIEW_SQL[view]}
      AND ${Prisma.join(conditions, ' AND ')}
  `;
}

function viewCondition(view: FeedView): Prisma.UserJobStateWhereInput {
  switch (view) {
    case 'saved':
      return { saved_at: { not: null } };
    case 'applied':
      return { applied_at: { not: null } };
    case 'hidden':
      return { hidden_at: { not: null } };
    case 'all':
      return { hidden_at: null };
  }
}

/**
 * The posted-date rule of a request: posted at or after `since`, and
 * whether a posting without a date is kept; null when there is none. An
 * explicit window drops undated postings; the default of view `all` (60
 * days) keeps them; `any` and the default of other views set no rule.
 */
function postedWindow(
  datePosted: DatePosted | undefined,
  view: FeedView,
  now: Date,
): { since: Date; keepUndated: boolean } | null {
  if (datePosted === undefined) {
    return view === 'all'
      ? { since: daysBefore(now, DEFAULT_MAX_AGE_DAYS), keepUndated: true }
      : null;
  }
  if (datePosted === 'any') {
    return null;
  }
  return {
    since: daysBefore(now, DATE_POSTED_DAYS[datePosted]),
    keepUndated: false,
  };
}

function datePostedConditions(
  datePosted: DatePosted | undefined,
  view: FeedView,
  now: Date,
): Prisma.UserJobStateWhereInput[] {
  const posted = postedWindow(datePosted, view, now);
  if (!posted) {
    return [];
  }
  return [
    {
      posting: posted.keepUndated
        ? { OR: [{ posted_at: null }, { posted_at: { gte: posted.since } }] }
        : { posted_at: { gte: posted.since } },
    },
  ];
}

function filterConditions(
  params: FeedQueryDto,
  view: FeedView,
  ctx: FeedQueryContext,
): Prisma.UserJobStateWhereInput[] {
  const conditions: Prisma.UserJobStateWhereInput[] = [];
  if (params.hideStale === true) {
    // The negation of isStalePosting.
    conditions.push({
      posting: {
        AND: [
          {
            OR: [
              { posted_at: null },
              { posted_at: { gte: daysBefore(ctx.now, STALE_POSTED_DAYS) } },
            ],
          },
          { OR: [{ expires_at: null }, { expires_at: { gte: ctx.now } }] },
        ],
        last_seen_at: { gte: daysBefore(ctx.now, STALE_UNSEEN_DAYS) },
      },
    });
  }
  if (view === 'all' && params.hideViewed === true) {
    conditions.push({ seen_at: null });
  }
  if (view === 'all' && params.hideApplied === true) {
    conditions.push({ applied_at: null });
  }
  if (typeof params.remote === 'boolean') {
    conditions.push({ posting: { is_remote: params.remote } });
  }
  if (params.employmentTypes?.length) {
    conditions.push({
      posting: { employment_type: { in: unique(params.employmentTypes) } },
    });
  }
  if (params.seniorities?.length) {
    const seniority = { in: unique(params.seniorities) };
    conditions.push({
      posting: params.seniorities.includes('mid')
        ? { OR: [{ seniority }, { seniority: null }] }
        : { seniority },
    });
  }
  if (typeof params.maxYearsExperience === 'number') {
    conditions.push({
      posting: {
        OR: [
          { min_years_experience: null },
          { min_years_experience: { lte: params.maxYearsExperience } },
        ],
      },
    });
  }
  if (typeof params.salaryMin === 'number') {
    const minUsd = ctx.salaryMinUsd ?? params.salaryMin;
    conditions.push({
      posting: {
        OR: [
          { salary_max_usd: { gte: minUsd } },
          { salary_max_usd: null, salary_min_usd: { gte: minUsd } },
          { salary_max_usd: null, salary_min_usd: null },
        ],
      },
    });
  }
  if (params.salaryRequired === true) {
    conditions.push({
      posting: {
        OR: [{ salary_min: { not: null } }, { salary_max: { not: null } }],
      },
    });
  }
  if (params.sources?.length) {
    conditions.push({ posting: { source: { in: unique(params.sources) } } });
  }
  if (params.matchTiers?.length) {
    conditions.push(matchTierCondition(params.matchTiers));
  }
  const eligibility = eligibilityCondition(
    params.eligibleCountries,
    params.excludeWorldwide,
  );
  if (eligibility) {
    conditions.push(eligibility);
  }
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
