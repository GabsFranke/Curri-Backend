import { JobListing } from '../../../types/job.types';
import { countryName, isCountryCode } from '../../countries/countries.util';
import {
  capDescription,
  firstKnownLabel,
  remoteLocationText,
  stringOr,
} from '../../postings/listing-normalizers';
import { htmlToText } from '../html-text.util';
import { httpUrlOrEmpty } from '../safe-url.util';

/**
 * One posting of a page of `GET /v1/companies/{id}/postings` (no
 * description); every field is read defensively.
 *
 * @see https://developers.smartrecruiters.com/docs/posting-api
 */
export interface SmartRecruitersPosting {
  id?: unknown;
  name?: unknown;
  releasedDate?: unknown;
  location?: unknown;
  company?: unknown;
  typeOfEmployment?: unknown;
}

/** `GET /v1/companies/{id}/postings/{postingId}`, the parts read. */
interface SmartRecruitersDetail {
  postingUrl?: unknown;
  jobAd?: unknown;
}

/** What a posting's detail adds to its listing. */
export interface SmartRecruitersPostingDetail {
  description: string;
  url: string;
}

/** Source id of every SmartRecruiters listing. */
export const SMARTRECRUITERS_SOURCE = 'smartrecruiters';

/** The `jobAd.sections` that make the description, in order. */
const DESCRIPTION_SECTIONS = [
  'jobDescription',
  'qualifications',
  'additionalInformation',
] as const;

/** Employment types by normalized `typeOfEmployment.label`; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/**
 * The plain text of a posting's detail: its job description,
 * qualifications and additional information sections, a blank line apart
 * (the company description is left out).
 */
export function smartRecruitersDetailText(detail: unknown): string {
  const sections = (
    (detail as SmartRecruitersDetail | null)?.jobAd as {
      sections?: unknown;
    } | null
  )?.sections as Record<string, unknown> | null | undefined;
  return DESCRIPTION_SECTIONS.map((name) =>
    htmlToText(
      stringOr((sections?.[name] as { text?: unknown } | null)?.text, ''),
    ),
  )
    .filter((text) => text !== '')
    .join('\n\n');
}

/**
 * A posting's description ({@link smartRecruitersDetailText}, capped) and
 * page URL from its detail; null when the detail has no usable posting
 * URL.
 */
export function smartRecruitersPostingDetail(
  detail: unknown,
): SmartRecruitersPostingDetail | null {
  const url = httpUrlOrEmpty(
    (detail as SmartRecruitersDetail | null)?.postingUrl,
  );
  if (!url) {
    return null;
  }
  return {
    url,
    description: capDescription(
      smartRecruitersDetailText(detail) || 'No description available.',
    ),
  };
}

/**
 * One posting of a remote-only list (`locationType=REMOTE`) as a listing
 * without its detail, or null for a posting without an id or a name.
 * Every posting is remote, open to its `location.country` when it has a
 * valid one, else to unknown places. Its `url` is the path of its detail
 * (`postingsPath/<id>`) until the detail gives the page URL.
 *
 * @param companyName - The company when the posting names none
 */
export function smartRecruitersRemoteListing(
  posting: SmartRecruitersPosting,
  postingsPath: string,
  companyName: string,
): JobListing | null {
  const id = stringOr(posting.id, '').trim();
  const title = stringOr(posting.name, '').trim();
  if (!id || !title) {
    return null;
  }

  const code = stringOr(
    (posting.location as { country?: unknown } | null)?.country,
    '',
  )
    .trim()
    .toUpperCase();
  const restrictions = isCountryCode(code) ? [code] : [];
  const remoteScope = restrictions.length > 0 ? 'restricted' : 'unknown';
  return {
    id,
    title,
    company:
      stringOr(
        (posting.company as { name?: unknown } | null)?.name,
        '',
      ).trim() || companyName,
    description: '',
    url: `${postingsPath}/${encodeURIComponent(id)}`,
    location: remoteLocationText(remoteScope, restrictions),
    isRemote: true,
    remoteScope,
    locationRestrictions: restrictions,
    employmentType: firstKnownLabel(
      (posting.typeOfEmployment as { label?: unknown } | null)?.label,
      EMPLOYMENT_TYPES,
    ),
    postedDate: isoDate(posting.releasedDate),
    source: SMARTRECRUITERS_SOURCE,
  };
}

/**
 * One posting of a list of every location type as a listing without its
 * detail (no description, an empty `url`), or null for a posting without
 * an id or a name: the board index reads every posting.
 *
 * - `location.remote` true: remote, open to its `location.country` when
 *   it has a valid one, else to unknown places (as
 *   {@link smartRecruitersRemoteListing});
 * - `location.hybrid` true, or neither: not remote, in its
 *   `location.country`, at its `fullLocation` (empty parts dropped).
 *
 * @param companyName - The company when the posting names none
 */
export function smartRecruitersPostingListing(
  posting: SmartRecruitersPosting,
  companyName: string,
): JobListing | null {
  const id = stringOr(posting.id, '').trim();
  const title = stringOr(posting.name, '').trim();
  if (!id || !title) {
    return null;
  }

  const location = (
    posting.location && typeof posting.location === 'object'
      ? posting.location
      : {}
  ) as { country?: unknown; remote?: unknown; fullLocation?: unknown };
  const code = stringOr(location.country, '').trim().toUpperCase();
  const country = isCountryCode(code) ? code : undefined;
  const common = {
    id,
    title,
    company:
      stringOr(
        (posting.company as { name?: unknown } | null)?.name,
        '',
      ).trim() || companyName,
    description: '',
    url: '',
    employmentType: firstKnownLabel(
      (posting.typeOfEmployment as { label?: unknown } | null)?.label,
      EMPLOYMENT_TYPES,
    ),
    postedDate: isoDate(posting.releasedDate),
    source: SMARTRECRUITERS_SOURCE,
  };
  if (location.remote === true) {
    const restrictions = country ? [country] : [];
    const remoteScope = country ? 'restricted' : 'unknown';
    return {
      ...common,
      location: remoteLocationText(remoteScope, restrictions),
      isRemote: true,
      remoteScope,
      locationRestrictions: restrictions,
    };
  }
  const place = stringOr(location.fullLocation, '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(', ');
  return {
    ...common,
    location: place || (country ? countryName(country) : ''),
    isRemote: false,
    country,
  };
}

/** An ISO 8601 date-time as a Date; an invalid Date when missing. */
function isoDate(value: unknown): Date {
  return typeof value === 'string' && value.trim() !== ''
    ? new Date(value.trim())
    : new Date(Number.NaN);
}
