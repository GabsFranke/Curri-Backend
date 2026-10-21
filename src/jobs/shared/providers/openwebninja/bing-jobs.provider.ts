import { Injectable } from '@nestjs/common';
import { ProviderPaging } from '../../../interfaces/job-provider.interface';
import { searchCountryName } from '../../countries/countries.util';
import { marketLanguages } from '../../countries/market-languages.util';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const BING_JOBS_SOURCE = 'bing';

/** Name in messages and logs. */
export const BING_JOBS_LABEL = 'Bing Jobs (OpenWeb Ninja)';

/**
 * 10 jobs a page (Bing's), at most 2 pages; each page is one request. A
 * first page took up to 13 s live and every request walks Bing's results
 * from the start, so a third would not fit the 60 s a search run gives a
 * search, and a search cut short is fetched again next run.
 */
export const BING_JOBS_PAGING: ProviderPaging = { pageSize: 10, maxPages: 2 };

/**
 * Bing's jobs vertical through OpenWeb Ninja's Real-Time Jobs Data API (see
 * {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-jobs-data/bing/search` with `query`, `page` and
 * `date_posted` (Bing's widest window is 7 days, so `month` is sent
 * unfiltered and older postings come back too); with a Location,
 * `location` = its English name (added to the query: Bing reads natural
 * language), `country` = its code (Bing's national index) and `language` =
 * its first market language; with the remote filter, `work_from_home=true`.
 * The API fetches each job's page for its description and apply link (not
 * billed). Its jobs are other boards' postings (LinkedIn, Jooble,
 * CareerBuilder...), merged with theirs by the deduplication. Jobs carry
 * an expiry date.
 */
@Injectable()
export class BingJobsProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: BING_JOBS_SOURCE,
        label: BING_JOBS_LABEL,
        searchPath: '/realtime-jobs-data/bing/search',
        paging: BING_JOBS_PAGING,
      },
      BingJobsProvider.name,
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
      params.language = marketLanguages(country)[0];
    }
    if (remote) {
      params.work_from_home = 'true';
    }
    return params;
  }
}
