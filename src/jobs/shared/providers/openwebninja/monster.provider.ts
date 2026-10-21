import { Injectable } from '@nestjs/common';
import { ProviderPaging } from '../../../interfaces/job-provider.interface';
import {
  OpenWebNinjaProvider,
  OpenWebNinjaSearch,
} from './openwebninja.provider';

/** Source id of every listing this provider returns. */
export const MONSTER_SOURCE = 'monster';

/** Name in messages and logs. */
export const MONSTER_LABEL = 'Monster (OpenWeb Ninja)';

/** 10 jobs a page (Monster's), at most 3 pages; each page is one request. */
export const MONSTER_PAGING: ProviderPaging = { pageSize: 10, maxPages: 3 };

/**
 * Monster (and CareerBuilder) through OpenWeb Ninja's Real-Time Jobs Data
 * API (see {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-jobs-data/monster/search` with `query`, `page` and
 * `date_posted` (Monster's refresh date, so a job's posting date can be
 * older than the window); with a Location, `country` = its code (Monster's
 * locale and market for it, searched country-wide); with the remote filter,
 * `remote_jobs_only=true`. A search row carries the whole job: the
 * description, the salary and the apply link.
 */
@Injectable()
export class MonsterProvider extends OpenWebNinjaProvider {
  constructor() {
    super(
      {
        source: MONSTER_SOURCE,
        label: MONSTER_LABEL,
        searchPath: '/realtime-jobs-data/monster/search',
        paging: MONSTER_PAGING,
      },
      MonsterProvider.name,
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
}
