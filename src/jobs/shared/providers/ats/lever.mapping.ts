import { JobListing } from '../../../types/job.types';
import { countryName, isCountryCode } from '../../countries/countries.util';
import {
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  stringArray,
  stringOr,
} from '../../postings/listing-normalizers';
import { htmlToText } from '../html-text.util';
import { httpUrlOrEmpty } from '../safe-url.util';
import { atsRemoteReach, readAtsLocation } from './ats-location.util';

/**
 * One posting of `GET /v0/postings/{company}?mode=json` (the response is
 * an array of them); every field is read defensively.
 *
 * @see https://github.com/lever/postings-api
 */
export interface LeverPosting {
  id?: unknown;
  text?: unknown;
  hostedUrl?: unknown;
  createdAt?: unknown;
  descriptionPlain?: unknown;
  description?: unknown;
  lists?: unknown;
  additionalPlain?: unknown;
  additional?: unknown;
  workplaceType?: unknown;
  country?: unknown;
  categories?: unknown;
  salaryRange?: unknown;
}

/** A posting's `categories`. */
interface LeverCategories {
  commitment?: unknown;
  location?: unknown;
  allLocations?: unknown;
}

/** A posting's `salaryRange`. */
interface LeverSalaryRange {
  min?: unknown;
  max?: unknown;
  currency?: unknown;
  interval?: unknown;
}

/** Source id of every Lever listing. */
export const LEVER_SOURCE = 'lever';

/** Employment types by normalized `categories.commitment`; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  contractor: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/** Multipliers that turn a `salaryRange` of each `interval` into an annual amount. */
const SALARY_INTERVAL_TO_ANNUAL: Record<string, number> = {
  peryearsalary: 1,
  permonthsalary: 12,
  perweeksalary: 52,
  perdaywage: 260,
  perhourwage: 2080,
};

/**
 * The plain text of a Lever posting: its description (`descriptionPlain`,
 * else the `description` HTML), then each of its `lists` (the list's
 * title, then its items), then its closing text (`additionalPlain`, else
 * the `additional` HTML), a blank line apart.
 */
export function leverPostingText(posting: LeverPosting): string {
  const lists = Array.isArray(posting.lists)
    ? (posting.lists as unknown[]).map((list) => {
        const { text, content } = (list ?? {}) as {
          text?: unknown;
          content?: unknown;
        };
        return [stringOr(text, '').trim(), htmlToText(stringOr(content, ''))]
          .filter((part) => part !== '')
          .join('\n');
      })
    : [];
  return [
    plainOrHtml(posting.descriptionPlain, posting.description),
    ...lists,
    plainOrHtml(posting.additionalPlain, posting.additional),
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

/**
 * One posting as a listing, or null for a posting without an id, a title
 * or a posting page URL.
 *
 * A posting whose `workplaceType` is remote is open to the countries of its
 * `country` and of its `categories.allLocations` ({@link readAtsLocation});
 * a hybrid or on-site one is in its `country`. `salaryRange` is annualized
 * by its `interval`.
 *
 * @param company - The company's name (Lever postings name none)
 */
export function leverPostingListing(
  posting: LeverPosting,
  company: string,
): JobListing | null {
  const id = stringOr(posting.id, '').trim();
  const title = stringOr(posting.text, '').trim();
  const url = httpUrlOrEmpty(posting.hostedUrl);
  if (!id || !title || !url) {
    return null;
  }

  const categories = (
    posting.categories && typeof posting.categories === 'object'
      ? posting.categories
      : {}
  ) as LeverCategories;
  const primaryLocation = stringOr(categories.location, '').trim();
  const allLocations = stringArray(categories.allLocations);
  const places = allLocations.length > 0 ? allLocations : [primaryLocation];
  const countryCode = stringOr(posting.country, '').trim().toUpperCase();
  const country = isCountryCode(countryCode) ? countryCode : undefined;
  const reach =
    stringOr(posting.workplaceType, '').toLowerCase() === 'remote'
      ? atsRemoteReach(readAtsLocation(places, [countryCode]))
      : undefined;

  const range = (
    posting.salaryRange && typeof posting.salaryRange === 'object'
      ? posting.salaryRange
      : {}
  ) as LeverSalaryRange;
  const salary = annualizeSalary(
    range.min,
    range.max,
    range.interval,
    SALARY_INTERVAL_TO_ANNUAL,
  );
  const hasSalary = salary.min !== undefined || salary.max !== undefined;

  return {
    id,
    title,
    company,
    description: capDescription(
      leverPostingText(posting) || 'No description available.',
    ),
    url,
    location:
      reach?.location ??
      (primaryLocation ||
        allLocations.join('; ') ||
        (country ? countryName(country) : '')),
    isRemote: reach !== undefined,
    remoteScope: reach?.remoteScope,
    locationRestrictions: reach?.locationRestrictions,
    country: reach ? undefined : country,
    employmentType: firstKnownLabel(categories.commitment, EMPLOYMENT_TYPES),
    salaryMin: salary.min,
    salaryMax: salary.max,
    salaryPeriod: salary.period,
    salaryCurrency: hasSalary
      ? stringOr(range.currency, '').trim().toUpperCase() || undefined
      : undefined,
    postedDate: fromEpochMs(posting.createdAt),
    source: LEVER_SOURCE,
  };
}

/** `plain` trimmed, else the text of `html`; empty when neither has any. */
function plainOrHtml(plain: unknown, html: unknown): string {
  return stringOr(plain, '').trim() || htmlToText(stringOr(html, ''));
}

/** Epoch milliseconds as a Date; an invalid Date when not a positive number. */
function fromEpochMs(value: unknown): Date {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Date(value)
    : new Date(Number.NaN);
}
