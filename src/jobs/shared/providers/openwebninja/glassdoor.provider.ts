import { Injectable } from '@nestjs/common';
import { JobListing } from '../../../types/job.types';
import {
  isCountryCode,
  searchCountryName,
} from '../../countries/countries.util';
import {
  annualizeSalary,
  numericJobId,
  stringOr,
} from '../../postings/listing-normalizers';
import { DAY_MS } from '../../postings/posting.constants';
import { httpUrlOrEmpty } from '../safe-url.util';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const GLASSDOOR_SOURCE = 'glassdoor';

/** Name in messages and logs. */
export const GLASSDOOR_LABEL = 'Glassdoor (OpenWeb Ninja)';

/**
 * Jobs asked for in the one request of a search (`limit`; live, 30 came
 * back in 3 s). Glassdoor pages with a cursor, which is not read: a search
 * is one request.
 */
export const GLASSDOOR_LIMIT = 30;

/**
 * Glassdoor's own site for a country, by ISO code (the API's `domain`);
 * every other country is searched on `www.glassdoor.com`.
 */
export const GLASSDOOR_DOMAINS: Readonly<Record<string, string>> = {
  AR: 'www.glassdoor.com.ar',
  AT: 'www.glassdoor.at',
  AU: 'www.glassdoor.com.au',
  BE: 'www.glassdoor.be',
  BR: 'www.glassdoor.com.br',
  CA: 'www.glassdoor.ca',
  CH: 'de.glassdoor.ch',
  DE: 'www.glassdoor.de',
  ES: 'www.glassdoor.es',
  FR: 'www.glassdoor.fr',
  GB: 'www.glassdoor.co.uk',
  HK: 'www.glassdoor.com.hk',
  IE: 'www.glassdoor.ie',
  IN: 'www.glassdoor.co.in',
  IT: 'www.glassdoor.it',
  MX: 'www.glassdoor.com.mx',
  NL: 'www.glassdoor.nl',
  NZ: 'www.glassdoor.co.nz',
  SG: 'www.glassdoor.sg',
};

/** The Location of a search without one: the API's default market. */
const DEFAULT_COUNTRY = 'US';

/** Multipliers that turn a Glassdoor `salary_period` into a year. */
const SALARY_PERIODS: Record<string, number> = {
  annual: 1,
  monthly: 12,
  weekly: 52,
  daily: 260,
  hourly: 2080,
};

/** One job of a Glassdoor search; every field is read defensively. */
interface GlassdoorJob {
  job_id?: unknown;
  job_title?: unknown;
  company_name?: unknown;
  location_name?: unknown;
  job_link?: unknown;
  age_in_days?: unknown;
  salary_currency?: unknown;
  salary_period?: unknown;
  salary_min?: unknown;
  salary_max?: unknown;
  salary_source?: unknown;
}

/**
 * Glassdoor through OpenWeb Ninja's Real-Time Jobs Data API (see
 * {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-jobs-data/glassdoor/job-search` with `query`,
 * `location` = the Location's English name (the US without one: Glassdoor
 * needs a location), `location_type=COUNTRY`, `domain` = the country's
 * Glassdoor site ({@link GLASSDOOR_DOMAINS}), `limit`
 * ({@link GLASSDOOR_LIMIT}) and `date_posted`; with the remote filter,
 * `remote_only=true`. One request a search (no paging). Live on
 * 2026-10-20, US searches answered in 3 s, Argentina's timed out at 30 s
 * on both `www.glassdoor.com.ar` and `www.glassdoor.com` (504).
 *
 * A search card has no description: the listing's is a placeholder with
 * `descriptionComplete: false`, so the job is not scored until the user
 * pastes the text. A job is remote when Glassdoor's location is "Remote"
 * or the search asked for remote jobs, restricted to the searched country
 * (an unknown reach without one); an on-site job is in the searched
 * country. The posting date is today minus `age_in_days`. Only a salary the employer stated is kept.
 */
@Injectable()
export class GlassdoorProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: GLASSDOOR_SOURCE,
        label: GLASSDOOR_LABEL,
        searchPath: '/realtime-jobs-data/glassdoor/job-search',
      },
      GlassdoorProvider.name,
    );
  }

  protected searchParams({
    text,
    country,
    remote,
    window,
  }: OpenWebNinjaSearch): Record<string, string> {
    const code = country ?? DEFAULT_COUNTRY;
    const params: Record<string, string> = {
      query: text,
      location: searchCountryName(code),
      location_type: 'COUNTRY',
      domain: GLASSDOOR_DOMAINS[code] ?? 'www.glassdoor.com',
      limit: String(GLASSDOOR_LIMIT),
      date_posted: window,
    };
    if (remote) {
      params.remote_only = 'true';
    }
    return params;
  }

  /** The jobs of a response: `data.jobs`. */
  protected jobsOf(response: unknown): unknown[] | undefined {
    const data =
      response && typeof response === 'object'
        ? (response as { data?: unknown }).data
        : undefined;
    const jobs =
      data && typeof data === 'object'
        ? (data as { jobs?: unknown }).jobs
        : undefined;
    return Array.isArray(jobs) ? (jobs as unknown[]) : undefined;
  }

  /** One Glassdoor job as a listing, or null without an id, a title or a link. */
  protected listingOf(
    job: object,
    search: OpenWebNinjaSearch,
  ): JobListing | null {
    const raw = job as GlassdoorJob;
    const id = numericJobId(raw.job_id);
    const title = stringOr(raw.job_title, '').trim();
    const url = httpUrlOrEmpty(raw.job_link);
    if (!id || !title || !url) {
      return null;
    }

    const place = stringOr(raw.location_name, '').trim();
    const remote = search.remote || /^remote$/i.test(place);
    const listing: JobListing = {
      id,
      title,
      company: stringOr(raw.company_name, '').trim() || 'Unknown Company',
      description: 'No description available.',
      descriptionComplete: false,
      url,
      location: place || (remote ? 'Remote' : ''),
      isRemote: remote,
      postedDate: this.postedDateOf(raw) ?? new Date(Number.NaN),
      source: this.source,
    };
    if (remote) {
      if (isCountryCode(search.country)) {
        listing.remoteScope = 'restricted';
        listing.locationRestrictions = [search.country];
      } else {
        listing.remoteScope = 'unknown';
      }
    } else {
      listing.country = search.country ?? DEFAULT_COUNTRY;
    }
    if (raw.salary_source === 'EMPLOYER_PROVIDED') {
      const salary = annualizeSalary(
        raw.salary_min,
        raw.salary_max,
        raw.salary_period,
        SALARY_PERIODS,
      );
      if (salary.min !== undefined || salary.max !== undefined) {
        listing.salaryMin = salary.min;
        listing.salaryMax = salary.max;
        listing.salaryPeriod = salary.period;
        const currency = stringOr(raw.salary_currency, '').trim().toUpperCase();
        if (currency) {
          listing.salaryCurrency = currency;
        }
      }
    }
    return listing;
  }

  /** Today (UTC midnight) minus `age_in_days`; undefined without an age. */
  protected postedDateOf(job: object): Date | undefined {
    const days = (job as GlassdoorJob).age_in_days;
    if (typeof days !== 'number' || !Number.isFinite(days) || days < 0) {
      return undefined;
    }
    const now = new Date();
    const today = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    );
    return new Date(today - Math.floor(days) * DAY_MS);
  }
}
