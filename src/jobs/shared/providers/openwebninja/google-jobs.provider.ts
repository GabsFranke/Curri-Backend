import { Injectable } from '@nestjs/common';
import { ProviderPaging } from '../../../interfaces/job-provider.interface';
import { searchCountryName } from '../../countries/countries.util';
import { marketLanguages } from '../../countries/market-languages.util';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const GOOGLE_JOBS_SOURCE = 'googlejobs';

/** Name in messages and logs. */
export const GOOGLE_JOBS_LABEL = 'Google Jobs (OpenWeb Ninja)';

/**
 * 10 jobs a page (Google's), at most 2 pages; each page is one request. A
 * page took up to 18.5 s live, so a third would not fit the 60 s a search
 * run gives a search, and a search cut short is fetched again next run.
 */
export const GOOGLE_JOBS_PAGING: ProviderPaging = {
  pageSize: 10,
  maxPages: 2,
};

/**
 * Google for Jobs through OpenWeb Ninja's Real-Time Jobs Data API (see
 * {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-jobs-data/google-jobs/search` with `query`, `page` and
 * `date_posted`; with a Location, the query ends with "in <its English
 * name>" (the API asks for the place inside the query), `country` = its
 * code and `language` = its first market language; with the remote filter,
 * `work_from_home=true`. Jobs carry the full description and the first
 * apply link Google lists.
 */
@Injectable()
export class GoogleJobsProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: GOOGLE_JOBS_SOURCE,
        label: GOOGLE_JOBS_LABEL,
        searchPath: '/realtime-jobs-data/google-jobs/search',
        paging: GOOGLE_JOBS_PAGING,
      },
      GoogleJobsProvider.name,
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
      query: country ? `${text} in ${searchCountryName(country)}` : text,
      page: String(page),
      date_posted: window,
    };
    if (country) {
      params.country = country.toLowerCase();
      params.language = marketLanguages(country)[0];
    }
    if (remote) {
      params.work_from_home = 'true';
    }
    return params;
  }
}
