import { Injectable } from '@nestjs/common';
import { ProviderPaging } from '../../../interfaces/job-provider.interface';
import { marketLanguages } from '../../countries/market-languages.util';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const INDEED_SOURCE = 'indeed';

/** Name in messages and logs. */
export const INDEED_LABEL = 'Indeed (OpenWeb Ninja)';

/** 10 jobs a page (Indeed's), at most 3 pages; each page is one request. */
export const INDEED_PAGING: ProviderPaging = { pageSize: 10, maxPages: 3 };

/**
 * Indeed through OpenWeb Ninja's Real-Time Indeed Data API (see
 * {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-indeed-data/search` with `query`, `page` and `date_posted`;
 * with a Location, `country` = its code (Indeed's market for that country,
 * sent upstream as a header, so any market is reachable) and `language` =
 * its first market language; with the remote filter, `work_from_home=true`
 * (jobs Indeed tags Remote; hybrid ones are left out). Jobs carry the full
 * description, the employer's apply link when Indeed has one, a hybrid
 * flag and the stated salary.
 */
@Injectable()
export class IndeedProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: INDEED_SOURCE,
        label: INDEED_LABEL,
        searchPath: '/realtime-indeed-data/search',
        paging: INDEED_PAGING,
      },
      IndeedProvider.name,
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
      params.language = marketLanguages(country)[0];
    }
    if (remote) {
      params.work_from_home = 'true';
    }
    return params;
  }
}
