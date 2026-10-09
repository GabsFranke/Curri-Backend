import type { JobPosting } from '@prisma/client';
import type { JobListing } from '../../types/job.types';
import { jobContentHash } from '../extraction/requirement-extractor.service';
import { httpUrlOrEmpty } from '../providers/safe-url.util';
import {
  classifySeniority,
  extractMinYearsExperience,
} from './posting-classifier.util';
import { POSTING_DESCRIPTION_MAX_CHARS } from './posting.constants';
import { inferRemote } from './remote.util';

/** Largest value a Postgres `INTEGER` salary column holds. */
const MAX_INT_SALARY = 2_147_483_647;

/** The `job_postings` columns a provider listing sets on create and update. */
export type PostingData = Pick<
  JobPosting,
  | 'source'
  | 'external_id'
  | 'title'
  | 'company'
  | 'description'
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
  | 'content_hash'
  | 'last_seen_at'
>;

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
 * - `description` is capped at {@link POSTING_DESCRIPTION_MAX_CHARS}, and
 *   `content_hash` is {@link jobContentHash} of the stored title, company and
 *   description, so it equals the requirements-cache key the matcher computes
 *   from {@link postingToListing}.
 * - `url` keeps only http(s) URLs.
 * - `is_remote` is the provider flag, else inferred from location and title.
 * - Salaries are rounded; values that are not finite or do not fit the
 *   integer column are dropped.
 * - `posted_at` is `null` for a missing or invalid date.
 * - `seniority` is {@link classifySeniority} of the title and
 *   `min_years_experience` is {@link extractMinYearsExperience} of the title
 *   and the stored description.
 */
export function listingToPostingData(
  listing: JobListing,
  seenAt: Date,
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

  return {
    source,
    external_id: externalId,
    title,
    company,
    description,
    url: httpUrlOrEmpty(listing.url),
    location: stringOr(listing.location, ''),
    is_remote: inferRemote(listing),
    employment_type: stringOr(listing.employmentType, '') || null,
    salary_min: toSalary(listing.salaryMin),
    salary_max: toSalary(listing.salaryMax),
    salary_currency: stringOr(listing.salaryCurrency, '') || null,
    posted_at: toDate(listing.postedDate),
    seniority: classifySeniority(title),
    min_years_experience: extractMinYearsExperience(`${title}\n${description}`),
    content_hash: jobContentHash({ title, company, description }),
    last_seen_at: seenAt,
  };
}

/**
 * A stored posting as a domain {@link JobListing}: `id` is the provider's
 * external id, `isRemote` is always set, and a missing `posted_at` becomes an
 * invalid date (mapped to `''` on the wire). Optional fields are present only
 * when the column is set.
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
  if (row.seniority) {
    listing.seniority = row.seniority;
  }
  if (row.min_years_experience !== null) {
    listing.minYearsExperience = row.min_years_experience;
  }
  return listing;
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
