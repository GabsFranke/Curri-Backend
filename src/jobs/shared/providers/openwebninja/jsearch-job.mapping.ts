import { JobListing } from '../../../types/job.types';
import { Seniority } from '../../../types/job-search.types';
import { countryName, isCountryCode } from '../../countries/countries.util';
import { currencyOfCountry } from '../../countries/country-currency.util';
import {
  SALARY_PERIOD_MULTIPLIERS,
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  stringArray,
  stringOr,
} from '../../postings/listing-normalizers';
import { httpUrlOrEmpty, withoutUtmParams } from '../safe-url.util';

/**
 * One job in the JSearch job object, which every OpenWeb Ninja job source
 * but Glassdoor returns (Indeed, LinkedIn, Google Jobs, Bing, Monster and
 * ZipRecruiter add fields of their own); every field is read defensively.
 *
 * @see https://www.openwebninja.com/api/real-time-jobs-data/docs
 */
export interface JSearchJob {
  job_id?: unknown;
  job_title?: unknown;
  employer_name?: unknown;
  job_apply_link?: unknown;
  job_description?: unknown;
  job_is_remote?: unknown;
  job_employment_type?: unknown;
  job_employment_types?: unknown;
  job_posted_at_datetime_utc?: unknown;
  job_posted_at_timestamp?: unknown;
  job_offer_expiration_datetime_utc?: unknown;
  job_location?: unknown;
  job_city?: unknown;
  job_state?: unknown;
  job_country?: unknown;
  job_min_salary?: unknown;
  job_max_salary?: unknown;
  job_salary_period?: unknown;
  job_salary_currency?: unknown;
  /** LinkedIn's level ("Entry level", "Mid-Senior level"). */
  job_seniority_level?: unknown;
  /** Indeed's hybrid flag (`job_is_remote` is false on a hybrid job). */
  job_indeed_is_hybrid?: unknown;
}

/** Employment types by normalized `job_employment_types` value. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contractor: 'CONTRACTOR',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/**
 * Seniority by LinkedIn's `job_seniority_level`. "Associate" and
 * "Mid-Senior level" each span several of the app's levels, so they map to
 * none and the title classifier decides at upsert.
 */
const LINKEDIN_LEVELS: Record<string, Seniority> = {
  internship: 'intern',
  entrylevel: 'entry',
  director: 'director',
  executive: 'director',
};

/**
 * A JSearch job as a listing, or null without an id, a title or a usable
 * apply link.
 *
 * - The link is `job_apply_link` (the employer's page when the API found
 *   one, else the job site's), without its `utm_*` parameters.
 * - The description is the plain-text `job_description`, line ends
 *   normalized.
 * - A job is remote when `job_is_remote` is true. It is restricted to its
 *   `job_country` when that is an ISO code, else to the search's country
 *   (`searchCountry`: the search found it there); with neither, its reach is
 *   unknown. An Indeed hybrid job is on-site, its location line starting with
 *   "Hybrid: "; `job_is_remote: null` (LinkedIn's usual answer) leaves
 *   `isRemote` unset.
 * - An on-site job is in its `job_country` when that is an ISO code; the
 *   location line is `job_location`, else the city, region and country.
 * - Salaries are annualized by `job_salary_period`; their currency is
 *   `job_salary_currency`, else, for an on-site job, its country's
 *   currency (Indeed gave "$1.000.000 por mes" in Argentina with no code).
 * - The posting time is `job_posted_at_datetime_utc`, else
 *   `job_posted_at_timestamp` (Unix seconds); an expiry date
 *   (`job_offer_expiration_datetime_utc`, Bing) is kept.
 */
export function jsearchListing(
  job: JSearchJob,
  source: string,
  searchCountry?: string,
): JobListing | null {
  const id = stringOr(job.job_id, '').trim();
  const title = stringOr(job.job_title, '').trim();
  const link = httpUrlOrEmpty(job.job_apply_link);
  if (!id || !title || !link) {
    return null;
  }

  const hybrid = job.job_indeed_is_hybrid === true;
  const isRemote =
    job.job_is_remote === true && !hybrid
      ? true
      : job.job_is_remote === false || hybrid
        ? false
        : undefined;
  const code = stringOr(job.job_country, '').trim().toUpperCase();
  const country = isRemote !== true && isCountryCode(code) ? code : undefined;
  const place = placeText(job, isCountryCode(code) ? code : undefined);
  const salary = annualizeSalary(
    job.job_min_salary,
    job.job_max_salary,
    job.job_salary_period,
    SALARY_PERIOD_MULTIPLIERS,
  );
  const description = plainText(job.job_description);

  const listing: JobListing = {
    id,
    title,
    company: stringOr(job.employer_name, '').trim() || 'Unknown Company',
    description: capDescription(description || 'No description available.'),
    url: withoutUtmParams(link),
    location: hybrid && place ? `Hybrid: ${place}` : place,
    employmentType:
      firstKnownLabel(
        stringArray(job.job_employment_types),
        EMPLOYMENT_TYPES,
      ) ?? firstKnownLabel(job.job_employment_type, EMPLOYMENT_TYPES),
    postedDate: jsearchPostedDate(job) ?? new Date(Number.NaN),
    seniority: firstKnownLabel(job.job_seniority_level, LINKEDIN_LEVELS),
    source,
  };
  if (isRemote !== undefined) {
    listing.isRemote = isRemote;
  }
  if (isRemote) {
    const reach = isCountryCode(code)
      ? code
      : isCountryCode(searchCountry)
        ? searchCountry
        : undefined;
    if (reach) {
      listing.remoteScope = 'restricted';
      listing.locationRestrictions = [reach];
    } else {
      listing.remoteScope = 'unknown';
    }
    listing.location = place || 'Remote';
  }
  if (country) {
    listing.country = country;
  }
  if (salary.min !== undefined || salary.max !== undefined) {
    listing.salaryMin = salary.min;
    listing.salaryMax = salary.max;
    listing.salaryPeriod = salary.period;
    const currency =
      stringOr(job.job_salary_currency, '').trim().toUpperCase() ||
      (country ? currencyOfCountry(country) : null);
    if (currency) {
      listing.salaryCurrency = currency;
    }
  }
  const expiresAt = isoDate(job.job_offer_expiration_datetime_utc);
  if (expiresAt) {
    listing.expiresAt = expiresAt;
  }
  return listing;
}

/**
 * When a JSearch job was posted: `job_posted_at_datetime_utc`, else
 * `job_posted_at_timestamp` (Unix seconds); undefined when neither is a
 * date.
 */
export function jsearchPostedDate(job: JSearchJob): Date | undefined {
  const iso = isoDate(job.job_posted_at_datetime_utc);
  if (iso) {
    return iso;
  }
  const seconds = job.job_posted_at_timestamp;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000)
    : undefined;
}

/**
 * Plain text with `\r\n` and `\r` line ends as `\n`, trailing spaces of
 * lines removed and at most one blank line in a row; empty for anything
 * but a string.
 */
export function plainText(value: unknown): string {
  return stringOr(value, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The location line: `job_location` up to a `•` (Google Jobs appends the
 * site it came through: "Darmstadt • über Stepstone"), else the city,
 * region and country name (repeats left out); empty when none is given.
 */
function placeText(job: JSearchJob, code: string | undefined): string {
  const given = stringOr(job.job_location, '')
    .split('•')[0]
    .replace(/\s+/g, ' ')
    .trim();
  if (given) {
    return given;
  }
  const parts: string[] = [];
  for (const part of [
    stringOr(job.job_city, '').trim(),
    stringOr(job.job_state, '').trim(),
    code ? countryName(code) : '',
  ]) {
    if (
      part &&
      !parts.some((kept) => kept.toLowerCase() === part.toLowerCase())
    ) {
      parts.push(part);
    }
  }
  return parts.join(', ');
}

/** An ISO 8601 date as a Date; undefined for anything else. */
function isoDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const date = new Date(value.trim());
  return Number.isNaN(date.getTime()) ? undefined : date;
}
