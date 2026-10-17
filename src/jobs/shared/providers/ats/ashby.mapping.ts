import { JobListing, SalaryPeriod } from '../../../types/job.types';
import { countryName } from '../../countries/countries.util';
import {
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  stringOr,
} from '../../postings/listing-normalizers';
import { htmlToText } from '../html-text.util';
import { httpUrlOrEmpty } from '../safe-url.util';
import {
  atsRemoteReach,
  atsSingleCountry,
  readAtsLocation,
} from './ats-location.util';

/**
 * One job of `GET /posting-api/job-board/{name}`; every field is read
 * defensively.
 *
 * @see https://developers.ashbyhq.com/docs/public-job-posting-api
 */
export interface AshbyJob {
  id?: unknown;
  title?: unknown;
  jobUrl?: unknown;
  publishedAt?: unknown;
  isListed?: unknown;
  workplaceType?: unknown;
  employmentType?: unknown;
  location?: unknown;
  secondaryLocations?: unknown;
  address?: unknown;
  descriptionPlain?: unknown;
  descriptionHtml?: unknown;
  compensation?: unknown;
}

/** One component of a job's `compensation`. */
interface AshbyCompensationComponent {
  compensationType?: unknown;
  interval?: unknown;
  currencyCode?: unknown;
  minValue?: unknown;
  maxValue?: unknown;
}

/** A job's annual salary, as listing fields. */
export interface AshbySalary {
  min?: number;
  max?: number;
  period?: SalaryPeriod;
  currency?: string;
}

/** Source id of every Ashby listing. */
export const ASHBY_SOURCE = 'ashby';

/** Employment types by normalized `employmentType`; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
};

/** The salary period kept: only yearly ranges are read. */
const ANNUAL: Record<string, number> = { year: 1 };

/**
 * A job's salary: the `Salary` component with interval `1 YEAR` of its
 * `compensation.summaryComponents`, else of its first compensation tier;
 * none when there is no such component or it has no amount.
 */
export function ashbySalary(compensation: unknown): AshbySalary {
  const { summaryComponents, compensationTiers } = (
    compensation && typeof compensation === 'object' ? compensation : {}
  ) as { summaryComponents?: unknown; compensationTiers?: unknown };
  const firstTier = Array.isArray(compensationTiers)
    ? (compensationTiers[0] as { components?: unknown } | undefined)
    : undefined;
  const components =
    Array.isArray(summaryComponents) && summaryComponents.length > 0
      ? summaryComponents
      : Array.isArray(firstTier?.components)
        ? firstTier.components
        : [];
  const salary = (components as unknown[]).find(
    (component): component is AshbyCompensationComponent =>
      !!component &&
      typeof component === 'object' &&
      (component as AshbyCompensationComponent).compensationType === 'Salary' &&
      stringOr((component as AshbyCompensationComponent).interval, '')
        .trim()
        .toUpperCase() === '1 YEAR',
  );
  if (!salary) {
    return {};
  }
  const { min, max, period } = annualizeSalary(
    salary.minValue,
    salary.maxValue,
    'year',
    ANNUAL,
  );
  if (min === undefined && max === undefined) {
    return {};
  }
  const currency = stringOr(salary.currencyCode, '').trim().toUpperCase();
  return { min, max, period, currency: currency || undefined };
}

/**
 * One job as a listing, or null for a job without an id, a title or a job
 * page URL. Whether the job is listed (`isListed`) is the caller's check.
 *
 * A job is remote when its `workplaceType` is Remote (`isRemote` is not
 * read: it is true on many hybrid jobs). A remote job is open to the
 * countries and regions of its address, its secondary locations' addresses
 * and its `location` text ({@link readAtsLocation}); a hybrid or on-site
 * one is in its address country. The salary is the yearly one
 * ({@link ashbySalary}).
 *
 * @param company - The company's name (Ashby jobs name none)
 */
export function ashbyJobListing(
  job: AshbyJob,
  company: string,
): JobListing | null {
  const id = stringOr(job.id, '').trim();
  const title = stringOr(job.title, '').trim();
  const url = httpUrlOrEmpty(job.jobUrl);
  if (!id || !title || !url) {
    return null;
  }

  const locationText = stringOr(job.location, '').trim();
  const addressCountry = countryOfAddress(job.address);
  const reach =
    stringOr(job.workplaceType, '').toLowerCase() === 'remote'
      ? atsRemoteReach(
          readAtsLocation([
            addressCountry,
            ...(Array.isArray(job.secondaryLocations)
              ? (job.secondaryLocations as unknown[]).map((secondary) =>
                  countryOfAddress(
                    (secondary as { address?: unknown } | null)?.address,
                  ),
                )
              : []),
            locationText,
          ]),
        )
      : undefined;
  const country = reach
    ? undefined
    : atsSingleCountry(readAtsLocation([addressCountry]));
  const salary = ashbySalary(job.compensation);

  return {
    id,
    title,
    company,
    description: capDescription(
      stringOr(job.descriptionPlain, '').trim() ||
        htmlToText(stringOr(job.descriptionHtml, '')) ||
        'No description available.',
    ),
    url,
    location:
      reach?.location ??
      (locationText || (country ? countryName(country) : '')),
    isRemote: reach !== undefined,
    remoteScope: reach?.remoteScope,
    locationRestrictions: reach?.locationRestrictions,
    country,
    employmentType: firstKnownLabel(job.employmentType, EMPLOYMENT_TYPES),
    salaryMin: salary.min,
    salaryMax: salary.max,
    salaryPeriod: salary.period,
    salaryCurrency: salary.currency,
    postedDate: isoDate(job.publishedAt),
    source: ASHBY_SOURCE,
  };
}

/** The `postalAddress.addressCountry` text of an address; empty when none. */
function countryOfAddress(address: unknown): string {
  const postal = (address as { postalAddress?: unknown } | null | undefined)
    ?.postalAddress as { addressCountry?: unknown } | null | undefined;
  return stringOr(postal?.addressCountry, '').trim();
}

/** An ISO 8601 date-time as a Date; an invalid Date when missing. */
function isoDate(value: unknown): Date {
  return typeof value === 'string' && value.trim() !== ''
    ? new Date(value.trim())
    : new Date(Number.NaN);
}
