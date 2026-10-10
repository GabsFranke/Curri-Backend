import type { JobPosting } from '@prisma/client';
import { REMOTE_SCOPES } from '../../types/job.types';
import type { JobListing, RemoteScope } from '../../types/job.types';
import { SENIORITIES } from '../../types/job-search.types';
import type { Seniority } from '../../types/job-search.types';
import { isCountryCode } from '../countries/countries.util';
import { jobContentHash } from '../extraction/requirement-extractor.service';
import { httpUrlOrEmpty } from '../providers/safe-url.util';
import {
  MAX_YEARS_EXPERIENCE,
  classifySeniority,
  extractMinYearsExperience,
} from './posting-classifier.util';
import { POSTING_DESCRIPTION_MAX_CHARS } from './posting.constants';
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
  | 'posted_at'
  | 'seniority'
  | 'min_years_experience'
  | 'country'
  | 'location_restrictions'
  | 'timezone_restrictions'
  | 'remote_scope'
  | 'expires_at'
  | 'content_hash'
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

/**
 * A USD salary column: null without a salary, the converted value, or
 * undefined (not written) when it cannot be converted.
 */
function usdColumn(
  amount: number | null,
  currency: string | null,
  toUsd: UsdConverter,
): number | null | undefined {
  if (amount === null) {
    return null;
  }
  return toUsd(amount, currency) ?? undefined;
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
 * - `description_complete` is false only for a listing that says its
 *   description is an excerpt (`descriptionComplete: false`).
 * - `description` is capped at {@link POSTING_DESCRIPTION_MAX_CHARS}, and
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
 * - `posted_at` and `expires_at` are `null` for a missing or invalid date.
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
  const externalId = typeof listing?.id === 'string' ? listing.id : '';
  if (!source || !externalId) {
    return null;
  }

  const title = stringOr(listing.title, '');
  const company = stringOr(listing.company, '');
  const description = stringOr(listing.description, '').slice(
    0,
    POSTING_DESCRIPTION_MAX_CHARS,
  );
  const isRemote = inferRemote(listing);
  const salaryMin = toSalary(listing.salaryMin);
  const salaryMax = toSalary(listing.salaryMax);
  const salaryCurrency = stringOr(listing.salaryCurrency, '') || null;
  const restrictions = isRemote
    ? [...new Set(listing.locationRestrictions ?? [])].filter(isCountryCode)
    : [];

  return {
    source,
    external_id: externalId,
    title,
    company,
    description,
    description_complete: listing.descriptionComplete !== false,
    url: httpUrlOrEmpty(listing.url),
    location: stringOr(listing.location, ''),
    is_remote: isRemote,
    employment_type: stringOr(listing.employmentType, '') || null,
    salary_min: salaryMin,
    salary_max: salaryMax,
    salary_currency: salaryCurrency,
    salary_min_usd: usdColumn(salaryMin, salaryCurrency, toUsd),
    salary_max_usd: usdColumn(salaryMax, salaryCurrency, toUsd),
    posted_at: toDate(listing.postedDate),
    seniority: knownSeniority(listing.seniority) ?? classifySeniority(title),
    min_years_experience:
      knownYears(listing.minYearsExperience) ??
      extractMinYearsExperience(`${title}\n${description}`),
    country:
      !isRemote && isCountryCode(listing.country) ? listing.country : null,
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
    content_hash: jobContentHash({ title, company, description }),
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

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function toSalary(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value);
  return rounded >= 0 && rounded <= MAX_INT_SALARY ? rounded : null;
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
