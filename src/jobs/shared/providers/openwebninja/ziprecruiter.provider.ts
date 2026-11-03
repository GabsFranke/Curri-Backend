import { Injectable } from '@nestjs/common';
import { JobListing } from '../../../types/job.types';
import { capDescription } from '../../postings/listing-normalizers';
import { JSearchJob, jsearchListing, plainText } from './jsearch-job.mapping';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const ZIPRECRUITER_SOURCE = 'ziprecruiter';

/** Name in messages and logs. */
export const ZIPRECRUITER_LABEL = 'ZipRecruiter (OpenWeb Ninja)';

/** The only markets ZipRecruiter serves (the API's `country`). */
export const ZIPRECRUITER_COUNTRIES: readonly string[] = ['US', 'CA'];

/** A ZipRecruiter job: the JSearch job plus the fields read here. */
interface ZipRecruiterJob extends JSearchJob {
  /** The teaser of a search card (about 200 characters). */
  ziprecruiter_short_description?: unknown;
  /** true when ZipRecruiter predicted the salary rather than the employer stating it. */
  ziprecruiter_salary_is_estimated?: unknown;
}

/**
 * ZipRecruiter through OpenWeb Ninja's Real-Time Jobs Data API (see
 * {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-jobs-data/ziprecruiter/search` with `query`, `page` and
 * `date_posted`; with a Location, `country` = its code; with the remote
 * filter, `remote_jobs_only=true`. One request a search, page 1 of 20
 * jobs: live answers took 15 to 30 s, so a second page would not fit the
 * 60 s a search run gives a search. ZipRecruiter serves only the US and
 * Canada ({@link ZIPRECRUITER_COUNTRIES}): a search for any other Location
 * is not sent ({@link canSearch}).
 *
 * A search card has no description, only a teaser: it is kept as the
 * description with `descriptionComplete: false` (the full text costs one
 * more request per job, `include_details`, which is never sent). A salary
 * ZipRecruiter estimated is left out. Live on 2026-10-20, US searches for
 * "react developer" and "software engineer" returned no jobs (each billed).
 */
@Injectable()
export class ZipRecruiterProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: ZIPRECRUITER_SOURCE,
        label: ZIPRECRUITER_LABEL,
        searchPath: '/realtime-jobs-data/ziprecruiter/search',
      },
      ZipRecruiterProvider.name,
    );
  }

  protected searchParams({
    text,
    country,
    remote,
    window,
    page,
  }: OpenWebNinjaSearch): Record<string, string> {
    const params: Record<string, string> = {
      query: text,
      page: String(page),
      date_posted: window,
    };
    if (country) {
      params.country = country.toLowerCase();
    }
    if (remote) {
      params.remote_jobs_only = 'true';
    }
    return params;
  }

  /** The US, Canada, or no Location (the API's default market, the US). */
  protected searchesIn(country: string | undefined): boolean {
    return country === undefined || ZIPRECRUITER_COUNTRIES.includes(country);
  }

  /**
   * The JSearch listing, with the teaser as an excerpt when the card has
   * no description, and without an estimated salary.
   */
  protected listingOf(
    job: object,
    search: OpenWebNinjaSearch,
  ): JobListing | null {
    const zipJob = job as ZipRecruiterJob;
    const listing = jsearchListing(zipJob, this.source, search.country);
    if (!listing) {
      return null;
    }
    if (!plainText(zipJob.job_description)) {
      const teaser = plainText(zipJob.ziprecruiter_short_description);
      if (teaser) {
        listing.description = capDescription(teaser);
      }
      listing.descriptionComplete = false;
    }
    if (zipJob.ziprecruiter_salary_is_estimated === true) {
      delete listing.salaryMin;
      delete listing.salaryMax;
      delete listing.salaryPeriod;
      delete listing.salaryCurrency;
    }
    return listing;
  }
}
