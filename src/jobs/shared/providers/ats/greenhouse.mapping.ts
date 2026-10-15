import { JobListing } from '../../../types/job.types';
import { countryName } from '../../countries/countries.util';
import {
  capDescription,
  numericJobId,
  stringOr,
} from '../../postings/listing-normalizers';
import { htmlToText } from '../html-text.util';
import { httpUrlOrEmpty } from '../safe-url.util';
import {
  AtsLocation,
  atsRemoteReach,
  atsSingleCountry,
  readAtsLocation,
} from './ats-location.util';

/**
 * One job of `GET /v1/boards/{token}/jobs` (with or without
 * `content=true`) or of `GET /v1/boards/{token}/jobs/{id}`; every field is
 * read defensively. Only the content and one-job answers carry `content`
 * and `offices`.
 *
 * @see https://developers.greenhouse.io/job-board.html
 */
export interface GreenhouseJob {
  id?: unknown;
  title?: unknown;
  absolute_url?: unknown;
  company_name?: unknown;
  location?: unknown;
  offices?: unknown;
  content?: unknown;
  first_published?: unknown;
  updated_at?: unknown;
}

/** Source id of every Greenhouse listing. */
export const GREENHOUSE_SOURCE = 'greenhouse';

/** The entities of entity-escaped HTML, by name. */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * Plain text of a Greenhouse job's `content`: HTML whose markup is itself
 * entity-escaped (`&lt;p&gt;Fish &amp;amp; chips&lt;/p&gt;`). The
 * escaping is undone once (`&lt;`, `&gt;`, `&quot;`, `&apos;`, `&amp;` and
 * numeric entities), then the HTML is read with {@link htmlToText}, which
 * decodes the entities of the text itself ("Fish & chips").
 */
export function greenhouseContentText(content: unknown): string {
  if (typeof content !== 'string') {
    return '';
  }
  const html = content.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (entity, decimal?: string, hex?: string, name?: string) => {
      const code = decimal
        ? Number(decimal)
        : hex
          ? Number.parseInt(hex, 16)
          : undefined;
      if (code !== undefined) {
        // Half of a surrogate pair would be a lone surrogate, which no
        // database write accepts: left as written, like an invalid code.
        return code > 0 &&
          code <= 0x10ffff &&
          (code < 0xd800 || code > 0xdfff)
          ? String.fromCodePoint(code)
          : entity;
      }
      return NAMED_ENTITIES[(name ?? '').toLowerCase()] ?? entity;
    },
  );
  return htmlToText(html);
}

/**
 * The non-blank names of a job's `offices`, or undefined when the answer
 * carries no `offices` (a list answer without `content`).
 */
export function greenhouseOfficeNames(
  job: GreenhouseJob,
): string[] | undefined {
  return Array.isArray(job.offices)
    ? (job.offices as unknown[])
        .map((office) =>
          stringOr((office as { name?: unknown } | null)?.name, '').trim(),
        )
        .filter((name) => name !== '')
    : undefined;
}

/**
 * One job as a listing, or null for a job without an id, a title or a
 * job page URL.
 *
 * Greenhouse has no remote flag: who may apply is read from the free-text
 * `location.name`, and from the `offices` names when the location names no
 * place ({@link readAtsLocation}). A job without a remote word is on-site,
 * in the one country its location names (none when it names several). The
 * date is `first_published` (`updated_at` changes with bulk edits).
 *
 * @param companyName - The company when the job names none
 * @param storedOfficeNames - The office names to read when the answer
 *   carries no `offices` (a list answer): those of the job's last content
 *   or one-job answer, so both answers map the same way
 */
export function greenhouseJobListing(
  job: GreenhouseJob,
  companyName: string,
  storedOfficeNames: readonly string[] = [],
): JobListing | null {
  const id = numericJobId(job.id);
  const title = stringOr(job.title, '').trim();
  const url = httpUrlOrEmpty(job.absolute_url);
  if (!id || !title || !url) {
    return null;
  }

  const locationName = stringOr(
    (job.location as { name?: unknown } | null)?.name,
    '',
  ).trim();
  const officeNames = greenhouseOfficeNames(job) ?? storedOfficeNames;
  const location = jobLocation(locationName, officeNames);
  const reach = location.remote ? atsRemoteReach(location) : undefined;
  const country = reach ? undefined : atsSingleCountry(location);

  return {
    id,
    title,
    company: stringOr(job.company_name, '').trim() || companyName,
    description: capDescription(
      greenhouseContentText(job.content) || 'No description available.',
    ),
    url,
    location:
      reach?.location ??
      (locationName ||
        officeNames.join('; ') ||
        (country ? countryName(country) : '')),
    isRemote: reach !== undefined,
    remoteScope: reach?.remoteScope,
    locationRestrictions: reach?.locationRestrictions,
    country,
    postedDate: isoDate(job.first_published ?? job.updated_at),
    source: GREENHOUSE_SOURCE,
  };
}

/**
 * What a job's `location.name` says, or, when it names neither a place nor
 * the whole world, what it and the `offices` names say together.
 */
function jobLocation(
  locationName: string,
  officeNames: readonly string[],
): AtsLocation {
  const location = readAtsLocation([locationName]);
  return location.codes.length > 0 || location.worldwide
    ? location
    : readAtsLocation([locationName, ...officeNames]);
}

/** An ISO 8601 date-time as a Date; an invalid Date when missing. */
function isoDate(value: unknown): Date {
  return typeof value === 'string' && value.trim() !== ''
    ? new Date(value.trim())
    : new Date(Number.NaN);
}
