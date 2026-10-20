import { Injectable } from '@nestjs/common';
import { ProviderPaging } from '../../../interfaces/job-provider.interface';
import { searchCountryName } from '../../countries/countries.util';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const LINKEDIN_SOURCE = 'linkedin';

/** Name in messages and logs. */
export const LINKEDIN_LABEL = 'LinkedIn (OpenWeb Ninja)';

/** 10 jobs a page (LinkedIn's), at most 3 pages; each page is one request. */
export const LINKEDIN_PAGING: ProviderPaging = { pageSize: 10, maxPages: 3 };

/**
 * LinkedIn's public jobs through OpenWeb Ninja's Real-Time LinkedIn Data
 * API (see {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-linkedin-data/search` with `query`, `page` and
 * `date_posted` (applied by LinkedIn; by relevance alone it returned
 * postings over a year old); with a Location, `location` = its English
 * name (LinkedIn's free-text location, which drives the geography) and
 * `country` = its code (the proxy's market); with the remote filter,
 * `remote_jobs_only=true`, which the API calls best-effort: LinkedIn's
 * logged-out pages have no workplace type, so it matches "remote" in the
 * title or location and returns few jobs. The API fetches each job's page
 * for its description (not billed). `job_is_remote` is mostly null, so
 * most jobs carry no remote flag; `job_seniority_level` gives the level.
 */
@Injectable()
export class LinkedInProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: LINKEDIN_SOURCE,
        label: LINKEDIN_LABEL,
        searchPath: '/realtime-linkedin-data/search',
        paging: LINKEDIN_PAGING,
      },
      LinkedInProvider.name,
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
      params.location = searchCountryName(country);
      params.country = country.toLowerCase();
    }
    if (remote) {
      params.remote_jobs_only = 'true';
    }
    return params;
  }
}
