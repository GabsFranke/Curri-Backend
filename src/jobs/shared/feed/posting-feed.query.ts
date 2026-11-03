import { Prisma } from '@prisma/client';
import type { JobPosting } from '@prisma/client';
import {
  FeedFacetsResponseDto,
  FeedFacetValueDto,
  MAX_FACET_VALUES,
  STACK_HELD_ITEMS,
} from '../../dashboard/feed/dto/feed.dto';
import {
  DATE_POSTED_DAYS,
  EMPLOYMENT_TYPES,
  MATCH_TIERS,
} from '../../dto/job-search-filters.dto';
import type {
  DatePosted,
  EmploymentType,
  FilterTermList,
} from '../../dto/job-search-filters.dto';
import { SENIORITIES } from '../../types/job-search.types';
import type { Seniority } from '../../types/job-search.types';
import { isCountryCode } from '../countries/countries.util';
import { companyStackKey } from '../postings/company-key.util';
import { DAY_MS, STALE_POSTED_DAYS } from '../postings/posting.constants';

/**
 * The posting side of a feed: posting conditions, posted windows, free-text
 * SQL, company stacks, sorts and facets. Pure (no I/O). Shared by the
 * dashboard feed, which reads a user's `user_job_states` rows, and the
 * public job board, which reads postings with no user.
 */

/** The posting filters of a feed request (filters contract 2.4). */
export interface PostingFilterParams {
  hideStale?: boolean;
  remote?: boolean;
  employmentTypes?: readonly EmploymentType[];
  seniorities?: readonly Seniority[];
  maxYearsExperience?: number;
  salaryMin?: number;
  salaryRequired?: boolean;
  sources?: readonly string[];
  eligibleCountries?: readonly string[];
  excludeWorldwide?: boolean;
  includeUnknownReach?: boolean;
}

/** The instant every age rule is measured from, and the USD salary floor. */
export interface PostingFilterContext {
  now: Date;
  /** `salaryMin` in annual USD; `salaryMin` itself when absent. */
  salaryMinUsd?: number;
}

/** The named posting conditions of a request, each absent when unset. */
export interface PostingFilterParts {
  notStale?: Prisma.JobPostingWhereInput;
  remote?: Prisma.JobPostingWhereInput;
  employmentTypes?: Prisma.JobPostingWhereInput;
  seniorities?: Prisma.JobPostingWhereInput;
  maxYears?: Prisma.JobPostingWhereInput;
  salaryMin?: Prisma.JobPostingWhereInput;
  salaryRequired?: Prisma.JobPostingWhereInput;
  sources?: Prisma.JobPostingWhereInput;
  eligibility?: Prisma.JobPostingWhereInput;
}

/** The order of {@link postingFilterConditions}. */
const PART_ORDER: ReadonlyArray<keyof PostingFilterParts> = [
  'notStale',
  'remote',
  'employmentTypes',
  'seniorities',
  'maxYears',
  'salaryMin',
  'salaryRequired',
  'sources',
  'eligibility',
];

/**
 * The posting conditions of a request:
 * - `hideStale` drops "may be closed" postings: posted more than
 *   {@link STALE_POSTED_DAYS} days ago, or past their expiry;
 * - `remote` = `is_remote`; `employmentTypes` = `employment_type IN`;
 *   `seniorities` = `seniority IN`, an unclassified posting counting as
 *   `mid`; `maxYearsExperience` keeps `min_years_experience <= N` and null;
 * - `salaryMin` (`ctx.salaryMinUsd`) = `COALESCE(salary_max_usd,
 *   salary_min_usd) >= value`, a posting with no USD salary kept;
 *   `salaryRequired` = a min or max salary in any currency;
 * - `sources` = `source IN`;
 * - `eligibleCountries`, `excludeWorldwide` and `includeUnknownReach`: see
 *   {@link postingEligibility}.
 * An empty list is no filter.
 */
export function postingFilterParts(
  params: PostingFilterParams,
  ctx: PostingFilterContext,
): PostingFilterParts {
  const parts: PostingFilterParts = {};
  if (params.hideStale === true) {
    // The negation of isStalePosting.
    parts.notStale = {
      AND: [
        {
          OR: [
            { posted_at: null },
            { posted_at: { gte: daysBefore(ctx.now, STALE_POSTED_DAYS) } },
          ],
        },
        { OR: [{ expires_at: null }, { expires_at: { gte: ctx.now } }] },
      ],
    };
  }
  if (typeof params.remote === 'boolean') {
    parts.remote = { is_remote: params.remote };
  }
  if (params.employmentTypes?.length) {
    parts.employmentTypes = {
      employment_type: { in: unique(params.employmentTypes) },
    };
  }
  if (params.seniorities?.length) {
    const seniority = { in: unique(params.seniorities) };
    parts.seniorities = params.seniorities.includes('mid')
      ? { OR: [{ seniority }, { seniority: null }] }
      : { seniority };
  }
  if (typeof params.maxYearsExperience === 'number') {
    parts.maxYears = {
      OR: [
        { min_years_experience: null },
        { min_years_experience: { lte: params.maxYearsExperience } },
      ],
    };
  }
  if (typeof params.salaryMin === 'number') {
    const minUsd = ctx.salaryMinUsd ?? params.salaryMin;
    parts.salaryMin = {
      OR: [
        { salary_max_usd: { gte: minUsd } },
        { salary_max_usd: null, salary_min_usd: { gte: minUsd } },
        { salary_max_usd: null, salary_min_usd: null },
      ],
    };
  }
  if (params.salaryRequired === true) {
    parts.salaryRequired = {
      OR: [{ salary_min: { not: null } }, { salary_max: { not: null } }],
    };
  }
  if (params.sources?.length) {
    parts.sources = { source: { in: unique(params.sources) } };
  }
  const eligibility = postingEligibility(
    params.eligibleCountries,
    params.excludeWorldwide,
    params.includeUnknownReach,
  );
  if (eligibility) {
    parts.eligibility = eligibility;
  }
  return parts;
}

/** {@link postingFilterParts} as a list, in a fixed order. */
export function postingFilterConditions(
  params: PostingFilterParams,
  ctx: PostingFilterContext,
): Prisma.JobPostingWhereInput[] {
  const parts = postingFilterParts(params, ctx);
  return PART_ORDER.flatMap((name) => {
    const part = parts[name];
    return part ? [part] : [];
  });
}

/**
 * Who-can-apply filter (location contract 1.6), or null when the request
 * sets neither field. With `countries`, a posting matches when it is remote
 * and restricted to any of them, remote and open worldwide (unless
 * `excludeWorldwide`), or on-site in any of them; a remote posting whose
 * reach is unknown matches only with `includeUnknownReach`.
 * `excludeWorldwide` alone only drops remote postings open worldwide, and
 * `includeUnknownReach` alone changes nothing.
 */
export function postingEligibility(
  countries: readonly string[] | undefined,
  excludeWorldwide: boolean | undefined,
  includeUnknownReach?: boolean,
): Prisma.JobPostingWhereInput | null {
  if (countries?.length) {
    const codes = unique(countries);
    return {
      OR: [
        {
          remote_scope: 'restricted',
          location_restrictions: { hasSome: codes },
        },
        ...(excludeWorldwide === true ? [] : [{ remote_scope: 'worldwide' }]),
        ...(includeUnknownReach === true ? [{ remote_scope: 'unknown' }] : []),
        { remote_scope: null, country: { in: codes } },
      ],
    };
  }
  if (excludeWorldwide === true) {
    // Spelled out: `not: 'worldwide'` alone would also drop null scopes.
    return {
      OR: [{ remote_scope: null }, { remote_scope: { not: 'worldwide' } }],
    };
  }
  return null;
}

/** Posted at or after `since`, and whether an undated posting is kept. */
export interface PostedWindow {
  since: Date;
  keepUndated: boolean;
}

/** The window of a request without `datePosted`. */
export interface DefaultPostedWindow {
  days: number;
  keepUndated: boolean;
}

/**
 * The posted-date rule of a request, or null when there is none: an
 * explicit `datePosted` window drops undated postings, `any` sets no rule,
 * and an absent `datePosted` takes `defaultWindow` (none when null).
 */
export function postedWindow(
  datePosted: DatePosted | undefined,
  defaultWindow: DefaultPostedWindow | null,
  now: Date,
): PostedWindow | null {
  if (datePosted === undefined) {
    return defaultWindow
      ? {
          since: daysBefore(now, defaultWindow.days),
          keepUndated: defaultWindow.keepUndated,
        }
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

/** {@link PostedWindow} as a posting condition. */
export function postedWindowCondition(
  window: PostedWindow,
): Prisma.JobPostingWhereInput {
  return window.keepUndated
    ? { OR: [{ posted_at: null }, { posted_at: { gte: window.since } }] }
    : { posted_at: { gte: window.since } };
}

/**
 * {@link PostedWindow} as SQL on the `job_postings` row aliased `alias`.
 *
 * @throws Error when `alias` is not a plain identifier
 */
export function postedWindowSql(
  window: PostedWindow,
  alias: string,
): Prisma.Sql {
  const p = tableAlias(alias);
  // Prisma binds a Date as timestamptz; the column holds UTC timestamps.
  const since = Prisma.sql`${window.since}::timestamptz AT TIME ZONE 'UTC'`;
  return window.keepUndated
    ? Prisma.sql`(${p}.posted_at IS NULL OR ${p}.posted_at >= ${since})`
    : Prisma.sql`${p}.posted_at >= ${since}`;
}

/**
 * Free-text filter lists and how each matches (contract D9): the posting
 * columns it searches and whether a posting must match ANY term (include)
 * or NO term (exclude).
 */
const TERM_LIST_RULES: ReadonlyArray<
  [list: FilterTermList, columns: string[], include: boolean]
> = [
  ['titleIncludes', ['title'], true],
  ['titleExcludes', ['title'], false],
  ['keywordIncludes', ['title', 'description'], true],
  ['keywordExcludes', ['title', 'description'], false],
  ['companies', ['company'], true],
  ['excludeCompanies', ['company'], false],
  ['locations', ['location'], true],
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
 * The free-text filters of a request as SQL conditions on the
 * `job_postings` row aliased `alias`, in {@link TERM_LIST_RULES} order: ANY
 * term of each include list and NO term of each exclude list, matched
 * case-insensitively as whole words ({@link termPattern}); keyword lists
 * search the title and the description. Patterns are bound parameters,
 * never interpolated. Empty when the request sets no list.
 *
 * @throws Error when `alias` is not a plain identifier
 */
export function termConditionsSql(
  params: Partial<Record<FilterTermList, readonly string[]>>,
  alias: string,
): Prisma.Sql[] {
  const p = tableAlias(alias);
  const conditions: Prisma.Sql[] = [];
  for (const [list, columns, include] of TERM_LIST_RULES) {
    const terms = params[list];
    if (!terms?.length) {
      continue;
    }
    const pattern = termsPattern(terms);
    const anyColumn = Prisma.join(
      columns.map(
        (column) => Prisma.sql`${p}.${Prisma.raw(column)} ~* ${pattern}`,
      ),
      ' OR ',
    );
    conditions.push(
      include ? Prisma.sql`(${anyColumn})` : Prisma.sql`NOT (${anyColumn})`,
    );
  }
  return conditions;
}

/** The columns a board sort reads. */
export type BoardSortRow = Pick<
  JobPosting,
  'id' | 'posted_at' | 'first_seen_at'
>;

/**
 * The public board's sorts, in memory (Prisma cannot order by an
 * expression), each ending with `id` asc so pages never overlap:
 * - `found`: `coalesce(posted_at, first_seen_at)` desc (the base order);
 * - `posted`: `posted_at` desc nulls last, then `first_seen_at` desc.
 */
export const BOARD_SORTS: Record<
  'found' | 'posted',
  (a: BoardSortRow, b: BoardSortRow) => number
> = {
  found: (a, b) => foundTime(b) - foundTime(a) || compareIds(a.id, b.id),
  posted: (a, b) =>
    comparePostedDesc(a.posted_at, b.posted_at) ||
    b.first_seen_at.getTime() - a.first_seen_at.getTime() ||
    compareIds(a.id, b.id),
};

/**
 * The stack of a feed row: the {@link companyStackKey} of its posting's
 * company, or `posting:<postingId>` (a stack of one) when the company is
 * blank or a placeholder. A company key never holds a `:`, so the two never
 * meet.
 */
export function feedStackKey(postingId: string, company: string): string {
  return companyStackKey(company) ?? `posting:${postingId}`;
}

/** A posting of a feed, in feed order, with its company. */
export interface StackItem {
  id: string;
  company: string;
}

/** One company's postings of a feed (see {@link stackFeedItems}). */
export interface FeedStack {
  /** {@link feedStackKey} of its postings. */
  key: string;
  /** The first posting's company, as posted. */
  company: string;
  /** Every posting of the stack, in feed order. */
  postingIds: string[];
}

/** A stack of a page, with the postings it holds (the first ones). */
export interface HeldStack extends FeedStack {
  held: string[];
}

/** One page of stacks (see {@link pageStacks}). */
export interface StackPage {
  stacks: HeldStack[];
  /** Every row stacked. */
  total: number;
  /** Every stack. */
  stackTotal: number;
  hasMore: boolean;
}

/** One stack's postings as a flat page (see {@link pageStackKey}). */
export interface StackKeyPage {
  postingIds: string[];
  /** The stack's postings. */
  total: number;
  hasMore: boolean;
}

/** A stack of a page as sent: what was read of the postings it holds. */
export interface LoadedStack {
  key: string;
  company: string;
  total: number;
  postingIds: string[];
}

/**
 * Feed rows, in feed order, grouped by {@link feedStackKey}: a stack sits
 * where its first row appears (its best job under the sort) and keeps its
 * rows in order.
 */
export function stackFeedItems(rows: readonly StackItem[]): FeedStack[] {
  const stacks = new Map<string, FeedStack>();
  for (const row of rows) {
    const key = feedStackKey(row.id, row.company);
    const stack = stacks.get(key);
    if (stack) {
      stack.postingIds.push(row.id);
    } else {
      stacks.set(key, { key, company: row.company, postingIds: [row.id] });
    }
  }
  return [...stacks.values()];
}

/**
 * One page of company stacks over every matching row: `skip` and `take`
 * count stacks, and each holds its first {@link STACK_HELD_ITEMS} postings.
 */
export function pageStacks(
  rows: readonly StackItem[],
  skip: number,
  take: number,
): StackPage {
  const stacks = stackFeedItems(rows);
  const page = stacks.slice(skip, skip + take);
  return {
    stacks: page.map((stack) => ({
      ...stack,
      held: stack.postingIds.slice(0, STACK_HELD_ITEMS),
    })),
    total: rows.length,
    stackTotal: stacks.length,
    hasMore: skip + page.length < stacks.length,
  };
}

/**
 * The stacks of a page with the held postings that were read (`loaded`), in
 * order; a stack none of whose held postings was read (pruned in between)
 * is left out. `total` counts every posting of the stack.
 */
export function loadedStacks(
  page: StackPage,
  loaded: ReadonlySet<string>,
): LoadedStack[] {
  return page.stacks.flatMap((stack) => {
    const postingIds = stack.held.filter((id) => loaded.has(id));
    return postingIds.length === 0
      ? []
      : [
          {
            key: stack.key,
            company: stack.company,
            total: stack.postingIds.length,
            postingIds,
          },
        ];
  });
}

/**
 * One page of the rows whose {@link feedStackKey} is `stackKey`, in feed
 * order; `skip` and `take` count those rows.
 */
export function pageStackKey(
  rows: readonly StackItem[],
  stackKey: string,
  skip: number,
  take: number,
): StackKeyPage {
  const ids = rows
    .filter((row) => feedStackKey(row.id, row.company) === stackKey)
    .map((row) => row.id);
  const postingIds = ids.slice(skip, skip + take);
  return {
    postingIds,
    total: ids.length,
    hasMore: skip + postingIds.length < ids.length,
  };
}

/** The columns {@link toFeedFacets} reads (a board row has no tier). */
export type FacetRow = {
  match_tier: string | null;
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

/** A table alias of the SQL forms: a plain identifier, never user text. */
const ALIAS = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function tableAlias(alias: string): Prisma.Sql {
  if (!ALIAS.test(alias)) {
    throw new Error(`Not a table alias: ${alias}`);
  }
  return Prisma.raw(alias);
}

/** `coalesce(posted_at, first_seen_at)` in epoch ms. */
function foundTime(row: BoardSortRow): number {
  return (row.posted_at ?? row.first_seen_at).getTime();
}

/** Newest first, a missing date last. */
function comparePostedDesc(a: Date | null, b: Date | null): number {
  if (a === null || b === null) {
    return a === b ? 0 : a === null ? 1 : -1;
  }
  return b.getTime() - a.getTime();
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}
