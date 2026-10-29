import type { JobPosting, Prisma } from '@prisma/client';
import { REMOTE_SCOPES, SALARY_PERIODS } from '../../types/job.types';
import type {
  JobListing,
  RemoteScope,
  SalaryPeriod,
} from '../../types/job.types';
import { SENIORITIES } from '../../types/job-search.types';
import type { Seniority } from '../../types/job-search.types';
import { isCountryCode } from '../countries/countries.util';
import { matchWordSet } from '../providers/feed-search.util';
import { httpUrlOrEmpty } from '../providers/safe-url.util';
import { jobContentHash } from './content-hash.util';
import { storableCut, storableText } from './listing-normalizers';
import {
  MAX_YEARS_EXPERIENCE,
  classifySeniority,
  extractMinYearsExperience,
} from './posting-classifier.util';
import {
  POSTING_DESCRIPTION_MAX_CHARS,
  SALARY_MAX_PLAUSIBLE_USD,
  SALARY_MIN_PLAUSIBLE_USD,
} from './posting.constants';
import { inferRemote } from './remote.util';

/** Largest value a Postgres `INTEGER` salary column holds. */
const MAX_INT_SALARY = 2_147_483_647;

/**
 * The `job_postings` columns a provider listing sets on create and update.
 * The USD salary columns are left out (undefined) when they cannot be
 * computed, so an update keeps the values a recompute wrote.
 */
export type PostingData = Pick<
  JobPosting,
  | 'source'
  | 'external_id'
  | 'title'
  | 'company'
  | 'description'
  | 'description_complete'
  | 'url'
  | 'location'
  | 'is_remote'
  | 'employment_type'
  | 'salary_min'
  | 'salary_max'
  | 'salary_currency'
  | 'salary_period'
  | 'posted_at'
  | 'seniority'
  | 'min_years_experience'
  | 'country'
  | 'location_restrictions'
  | 'timezone_restrictions'
  | 'remote_scope'
  | 'expires_at'
  | 'content_hash'
  | 'search_words'
  | 'last_seen_at'
> &
  Partial<Pick<JobPosting, 'salary_min_usd' | 'salary_max_usd'>>;

/**
 * Annual `amount` in `currency` as annual USD, or null when it cannot be
 * converted (`ExchangeRatesService.toUsd`).
 */
export type UsdConverter = (
  amount: number | null,
  currency: string | null,
) => number | null;

/** The salary columns of a posting ({@link listingToPostingData}). */
type SalaryColumns = Pick<
  PostingData,
  | 'salary_min'
  | 'salary_max'
  | 'salary_currency'
  | 'salary_period'
  | 'salary_min_usd'
  | 'salary_max_usd'
>;

/** Every salary column empty: no salary, or one dropped as implausible. */
const NO_SALARY: SalaryColumns = {
  salary_min: null,
  salary_max: null,
  salary_currency: null,
  salary_period: null,
  salary_min_usd: null,
  salary_max_usd: null,
};

/**
 * The salary columns of a listing: the annual amounts, the currency, the
 * posted period and the USD values (left out when not convertible), or
 * {@link NO_SALARY} when a bound is implausible ({@link isPlausibleUsd}).
 */
function postedSalary(listing: JobListing, toUsd: UsdConverter): SalaryColumns {
  const min = toSalary(listing.salaryMin);
  const max = toSalary(listing.salaryMax);
  if (min === null && max === null) {
    return NO_SALARY;
  }
  const currency = storableOr(listing.salaryCurrency, '') || null;
  const minUsd = min === null ? null : toUsd(min, currency);
  const maxUsd = max === null ? null : toUsd(max, currency);
  if (![minUsd, maxUsd].every(isPlausibleUsd)) {
    return NO_SALARY;
  }
  return {
    salary_min: min,
    salary_max: max,
    salary_currency: currency,
    salary_period:
      SALARY_PERIODS.find((each) => each === listing.salaryPeriod) ?? null,
    salary_min_usd: min === null ? null : (minUsd ?? undefined),
    salary_max_usd: max === null ? null : (maxUsd ?? undefined),
  };
}

/**
 * Whether an annual USD salary bound is plausible: between
 * {@link SALARY_MIN_PLAUSIBLE_USD} and {@link SALARY_MAX_PLAUSIBLE_USD};
 * null (no bound, or not convertible) counts as plausible.
 */
export function isPlausibleUsd(usd: number | null): boolean {
  return (
    usd === null ||
    (usd >= SALARY_MIN_PLAUSIBLE_USD && usd <= SALARY_MAX_PLAUSIBLE_USD)
  );
}

/** Whether `period` is a {@link SalaryPeriod}. */
export function isSalaryPeriod(period: unknown): period is SalaryPeriod {
  return SALARY_PERIODS.some((each) => each === period);
}

/** `(source, external_id)` of a posting, the key of its unique index. */
export function postingKey(source: string, externalId: string): string {
  return `${normalizeSource(source)}:${externalId}`;
}

/** Source ids are stored trimmed and lowercased, as the registry reports them. */
export function normalizeSource(source: string): string {
  return source.trim().toLowerCase();
}

/**
 * Column values for one provider listing seen at `seenAt`, or `null` when it
 * has no source or external id to key it by.
 *
 * - Every text, and every string of a list, is stored as the database
 *   takes it ({@link storableText}: no NUL, no lone surrogate), so one bad
 *   character cannot fail the transaction of a provider's whole page. A
 *   text already storable (the board index makes its own) is unchanged.
 * - `description_complete` is false only for a listing that says its
 *   description is an excerpt (`descriptionComplete: false`).
 * - `description` is capped at {@link POSTING_DESCRIPTION_MAX_CHARS}, one
 *   character short when the cut would split an emoji ({@link storableCut}),
 *   and
 *   `content_hash` is {@link jobContentHash} of the stored title, company and
 *   description, so it equals the requirements-cache key the matcher computes
 *   from {@link postingToListing}.
 * - `url` keeps only http(s) URLs.
 * - `is_remote` is the provider flag, else inferred from location and title.
 * - Salaries are rounded; values that are not finite or do not fit the
 *   integer column are dropped. `salary_min_usd` and `salary_max_usd` are
 *   them in annual USD through `toUsd`: null without a salary, left out
 *   (undefined: an update keeps the stored value) when `toUsd` cannot
 *   convert it (no rate loaded yet, an unknown currency, or no converter).
 *   `salary_period` is the period as posted (null without a salary).
 * - Sanity: a salary with a bound below {@link SALARY_MIN_PLAUSIBLE_USD} or
 *   above {@link SALARY_MAX_PLAUSIBLE_USD} a year in USD (the amount itself
 *   for USD) is dropped whole: amounts, currency, period and USD all null.
 *   A salary that cannot be converted cannot be judged and is kept.
 * - `posted_at` and `expires_at` are `null` for a missing or invalid date.
 * - `search_words` is the {@link matchWordSet} of the stored title, the
 *   words the board search matches a query against.
 * - `seniority` is the provider's level when it is a known
 *   {@link Seniority}, else {@link classifySeniority} of the title;
 *   `min_years_experience` is the provider's figure when it gives a whole
 *   number in 0..{@link MAX_YEARS_EXPERIENCE}, else
 *   {@link extractMinYearsExperience} of the title and the stored
 *   description.
 * - Reach (contract L3): a remote posting stores its valid ISO
 *   `location_restrictions` (each once), its finite `timezone_restrictions`
 *   and its `remote_scope` (the provider's, else `unknown`; `restricted`
 *   without a valid country becomes `unknown`). An on-site posting stores
 *   only its `country` (a valid ISO code, else null) and no scope.
 */
export function listingToPostingData(
  listing: JobListing,
  seenAt: Date,
  toUsd: UsdConverter = () => null,
): PostingData | null {
  const source =
    typeof listing?.source === 'string' ? normalizeSource(listing.source) : '';
  const externalId = storableOr(listing?.id, '');
  if (!source || !externalId) {
    return null;
  }

  const title = storableOr(listing.title, '');
  const company = storableOr(listing.company, '');
  const description = storableCut(
    typeof listing.description === 'string' ? listing.description : '',
    POSTING_DESCRIPTION_MAX_CHARS,
  );
  const isRemote = inferRemote(listing);
  const posted = postedSalary(listing, toUsd);
  const restrictions = isRemote
    ? [
        ...new Set(
          (listing.locationRestrictions ?? []).map((code) =>
            storableOr(code, ''),
          ),
        ),
      ].filter(isCountryCode)
    : [];
  const country = storableOr(listing.country, '');

  return {
    source,
    external_id: externalId,
    title,
    company,
    description,
    description_complete: listing.descriptionComplete !== false,
    url: httpUrlOrEmpty(storableOr(listing.url, '')),
    location: storableOr(listing.location, ''),
    is_remote: isRemote,
    employment_type: storableOr(listing.employmentType, '') || null,
    ...posted,
    posted_at: toDate(listing.postedDate),
    seniority: knownSeniority(listing.seniority) ?? classifySeniority(title),
    min_years_experience:
      knownYears(listing.minYearsExperience) ??
      extractMinYearsExperience(`${title}\n${description}`),
    country: !isRemote && isCountryCode(country) ? country : null,
    location_restrictions: restrictions,
    timezone_restrictions: isRemote
      ? (listing.timezoneRestrictions ?? []).filter(
          (offset) => typeof offset === 'number' && Number.isFinite(offset),
        )
      : [],
    remote_scope: isRemote
      ? toRemoteScope(listing.remoteScope, restrictions)
      : null,
    expires_at: toDate(listing.expiresAt),
    content_hash: jobContentHash({
      title,
      company,
      description,
      source,
      id: externalId,
    }),
    search_words: [...matchWordSet(title)],
    last_seen_at: seenAt,
  };
}

/**
 * A stored posting as a domain {@link JobListing}: `id` is the provider's
 * external id, `isRemote` is always set, and a missing `posted_at` becomes an
 * invalid date (mapped to `''` on the wire). Optional fields are present only
 * when the column is set (the restriction lists only when not empty).
 */
export function postingToListing(row: JobPosting): JobListing {
  const listing: JobListing = {
    id: row.external_id,
    source: row.source,
    title: row.title,
    company: row.company,
    description: row.description,
    url: row.url,
    location: row.location,
    isRemote: row.is_remote,
    postedDate: row.posted_at ?? new Date(Number.NaN),
  };
  if (row.employment_type) {
    listing.employmentType = row.employment_type;
  }
  if (row.salary_min !== null) {
    listing.salaryMin = row.salary_min;
  }
  if (row.salary_max !== null) {
    listing.salaryMax = row.salary_max;
  }
  if (row.salary_currency) {
    listing.salaryCurrency = row.salary_currency;
  }
  if (typeof row.salary_min_usd === 'number') {
    listing.salaryMinUsd = row.salary_min_usd;
  }
  if (typeof row.salary_max_usd === 'number') {
    listing.salaryMaxUsd = row.salary_max_usd;
  }
  const period = SALARY_PERIODS.find((each) => each === row.salary_period);
  if (period) {
    listing.salaryPeriod = period;
  }
  if (row.seniority) {
    listing.seniority = row.seniority;
  }
  if (row.min_years_experience !== null) {
    listing.minYearsExperience = row.min_years_experience;
  }
  if (row.country) {
    listing.country = row.country;
  }
  if (row.location_restrictions.length > 0) {
    listing.locationRestrictions = [...row.location_restrictions];
  }
  if (!row.description_complete) {
    listing.descriptionComplete = false;
  }
  if (row.timezone_restrictions.length > 0) {
    listing.timezoneRestrictions = [...row.timezone_restrictions];
  }
  const scope = REMOTE_SCOPES.find((known) => known === row.remote_scope);
  if (scope) {
    listing.remoteScope = scope;
  }
  if (row.expires_at) {
    listing.expiresAt = row.expires_at;
  }
  return listing;
}

/**
 * The columns deduplication compares, which the Location check of a
 * logged posting reads too: a read of these instead of whole rows.
 */
export const DEDUP_COLUMNS = {
  id: true,
  source: true,
  external_id: true,
  url: true,
  title: true,
  company: true,
  is_remote: true,
  remote_scope: true,
  location_restrictions: true,
} as const satisfies Prisma.JobPostingSelect;

/** A stored posting's {@link DEDUP_COLUMNS}. */
export type DedupRow = Pick<JobPosting, keyof typeof DEDUP_COLUMNS>;

/**
 * A stored posting as the listing deduplication compares: its source, id,
 * link, title, company and reach, as {@link postingToListing} gives them.
 * The fields deduplication never reads are left empty.
 */
export function dedupListing(row: DedupRow): JobListing {
  const listing: JobListing = {
    id: row.external_id,
    source: row.source,
    title: row.title,
    company: row.company,
    description: '',
    url: row.url,
    location: '',
    isRemote: row.is_remote,
    postedDate: new Date(Number.NaN),
  };
  if (row.location_restrictions.length > 0) {
    listing.locationRestrictions = [...row.location_restrictions];
  }
  const scope = REMOTE_SCOPES.find((known) => known === row.remote_scope);
  if (scope) {
    listing.remoteScope = scope;
  }
  return listing;
}

/**
 * Ids of the stored postings merged into `kept`: every other provider id
 * the deduplicated listing carries in `sourceIds`, as stored rows (looked
 * up in `rowByKey` by {@link postingKey}).
 */
export function mergedCopies(
  listing: JobListing,
  kept: DedupRow,
  rowByKey: ReadonlyMap<string, DedupRow>,
): string[] {
  const ids = new Set<string>();
  for (const [source, id] of Object.entries(listing.sourceIds ?? {})) {
    const row = rowByKey.get(postingKey(source, id));
    if (row && row.id !== kept.id) {
      ids.add(row.id);
    }
  }
  return [...ids];
}

/** A provider seniority when it is a known {@link Seniority}. */
function knownSeniority(value: unknown): Seniority | undefined {
  return SENIORITIES.find((known) => known === value);
}

/** Provider years of experience when a whole number in range. */
function knownYears(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_YEARS_EXPERIENCE
    ? value
    : undefined;
}

/**
 * The stored scope of a remote posting: the provider's when known, except
 * that `restricted` needs at least one valid country; else `unknown`.
 */
function toRemoteScope(
  scope: RemoteScope | undefined,
  restrictions: string[],
): RemoteScope {
  if (scope === 'restricted' && restrictions.length === 0) {
    return 'unknown';
  }
  return REMOTE_SCOPES.find((known) => known === scope) ?? 'unknown';
}

/** `value` as stored ({@link storableText}) when it is a string, else `fallback`. */
function storableOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? storableText(value) : fallback;
}

/**
 * A salary bound rounded; null when it is not a number, not above 0 (a
 * provider's 0 means "not given", it must not make the salary implausible)
 * or does not fit an integer.
 */
function toSalary(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value);
  return rounded > 0 && rounded <= MAX_INT_SALARY ? rounded : null;
}

function toDate(value: unknown): Date | null {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string' && value
        ? new Date(value)
        : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}
