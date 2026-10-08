import type { JobPosting, Prisma, UserJobState } from '@prisma/client';
import {
  DAY_MS,
  DEFAULT_MAX_AGE_DAYS,
  STALE_POSTED_DAYS,
  STALE_UNSEEN_DAYS,
} from '../../shared/postings/posting.constants';
import {
  DEFAULT_FEED_LIMIT,
  DEFAULT_FEED_SORT,
  FeedAge,
  FeedQueryDto,
  FeedSort,
  FeedView,
  defaultFeedAge,
} from './dto/feed.dto';

/** Who the feed is for and the instant every age rule is measured from. */
export interface FeedQueryContext {
  userId: string;
  now: Date;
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
> & {
  posting: Pick<JobPosting, 'posted_at' | 'last_seen_at' | 'content_hash'>;
};

/**
 * Feed `where`, `orderBy` and paging for one request (contract 3.4 feed
 * rules). Pure: no I/O, every age rule measured from `ctx.now`.
 *
 * - view: `all` = not hidden; `saved`, `applied`, `hidden` = that timestamp
 *   set (saved and applied postings stay in their views when hidden).
 * - age (default `default` for view `all`, else `all`): `default` drops
 *   postings posted more than 60 days ago; `fresh` also drops stale ones
 *   (see {@link isStalePosting}); a posting without a posted date is kept.
 * - filters: `remote` = `is_remote`; `salaryMin` =
 *   `COALESCE(salary_max, salary_min) >= value` (no salary is excluded);
 *   `sources` = `source IN (...)` (an empty list is no filter); `matchTier`.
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
        ...ageConditions(params.age ?? defaultFeedAge(view), ctx.now),
        ...filterConditions(params),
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
 * `where` of the `new` badge count, the rows {@link isNewState} flags. Like
 * every count it ignores the request's view, age and filters.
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
 * that timestamp set, ignoring the request's view, age and filters.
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
 * or not returned by any provider for {@link STALE_UNSEEN_DAYS} days.
 */
export function isStalePosting(
  posting: Pick<FeedFlagRow['posting'], 'posted_at' | 'last_seen_at'>,
  now: Date,
): boolean {
  const postedBefore = daysBefore(now, STALE_POSTED_DAYS).getTime();
  const seenBefore = daysBefore(now, STALE_UNSEEN_DAYS).getTime();
  return (
    (posting.posted_at !== null &&
      posting.posted_at.getTime() < postedBefore) ||
    posting.last_seen_at.getTime() < seenBefore
  );
}

/**
 * "Score may be outdated" (D13): the posting has a stored score and either
 * the profile fingerprint or the posting content changed since scoring.
 * Always false without a score.
 */
export function isScoreOutdated(
  row: Pick<
    FeedFlagRow,
    | 'match_score'
    | 'match_scored_at'
    | 'match_profile_fingerprint'
    | 'match_content_hash'
    | 'posting'
  >,
  currentFingerprint: string,
): boolean {
  if (row.match_score === null || row.match_scored_at === null) {
    return false;
  }
  return (
    row.match_profile_fingerprint !== currentFingerprint ||
    row.match_content_hash !== row.posting.content_hash
  );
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

function ageConditions(
  age: FeedAge,
  now: Date,
): Prisma.UserJobStateWhereInput[] {
  if (age === 'all') {
    return [];
  }
  const conditions = [postedSince(daysBefore(now, DEFAULT_MAX_AGE_DAYS))];
  if (age === 'fresh') {
    conditions.push(postedSince(daysBefore(now, STALE_POSTED_DAYS)), {
      posting: { last_seen_at: { gte: daysBefore(now, STALE_UNSEEN_DAYS) } },
    });
  }
  return conditions;
}

/** Posted at or after `since`, or no posted date. */
function postedSince(since: Date): Prisma.UserJobStateWhereInput {
  return {
    posting: { OR: [{ posted_at: null }, { posted_at: { gte: since } }] },
  };
}

function filterConditions(
  params: FeedQueryDto,
): Prisma.UserJobStateWhereInput[] {
  const conditions: Prisma.UserJobStateWhereInput[] = [];
  if (typeof params.remote === 'boolean') {
    conditions.push({ posting: { is_remote: params.remote } });
  }
  if (typeof params.salaryMin === 'number') {
    conditions.push({
      posting: {
        OR: [
          { salary_max: { gte: params.salaryMin } },
          { salary_max: null, salary_min: { gte: params.salaryMin } },
        ],
      },
    });
  }
  if (params.sources?.length) {
    conditions.push({ posting: { source: { in: [...params.sources] } } });
  }
  if (params.matchTier) {
    conditions.push({ match_tier: params.matchTier });
  }
  return conditions;
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}
