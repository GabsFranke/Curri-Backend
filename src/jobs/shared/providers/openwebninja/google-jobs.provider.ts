import { Injectable } from '@nestjs/common';
import { ProviderPaging } from '../../../interfaces/job-provider.interface';
import { JobListing } from '../../../types/job.types';
import { searchCountryName } from '../../countries/countries.util';
import { marketLanguages } from '../../countries/market-languages.util';
import { stringOr } from '../../postings/listing-normalizers';
import { JSearchJob, jsearchListing } from './jsearch-job.mapping';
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

/** A Google Jobs job: the JSearch job plus the field read here. */
interface GoogleJob extends JSearchJob {
  /** The posting's Google docid. */
  job_uid?: unknown;
}

/**
 * Google for Jobs through OpenWeb Ninja's Real-Time Jobs Data API (see
 * {@link OpenWebNinjaProvider}).
 *
 * `GET /realtime-jobs-data/google-jobs/search` with `query`, `page` and
 * `date_posted`; with a Location, the query ends with "in <its English
 * name>" (the API asks for the place inside the query), `country` = its
 * code and `language` = its first market language; with the remote filter,
 * `work_from_home=true`. Jobs carry the full description and the first
 * apply link Google lists, and are keyed on Google's docid
 * ({@link listingOf}).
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

  /**
   * The JSearch listing, keyed on the posting's docid. `job_id` decodes to
   * `<docid>:<token>` and the token changes between searches (as in
   * SerpApi's Google results, see serpApiJobId), so a job found again would
   * be a new posting: the id is `job_uid`, else the decoded `job_id` up to
   * its first `:`, else `job_id` as given.
   */
  protected listingOf(
    job: object,
    search: OpenWebNinjaSearch,
  ): JobListing | null {
    const listing = jsearchListing(job, this.source, search.country);
    if (listing) {
      listing.id = googleDocId(job) ?? listing.id;
    }
    return listing;
  }
}

/** The docid of a Google Jobs job; undefined when it names none. */
function googleDocId({ job_uid, job_id }: GoogleJob): string | undefined {
  const uid = stringOr(job_uid, '').trim();
  if (uid) {
    return uid;
  }
  const decoded = Buffer.from(stringOr(job_id, '').trim(), 'base64').toString(
    'utf8',
  );
  const end = decoded.indexOf(':');
  const docid = end > 0 ? decoded.slice(0, end).trim() : '';
  return docid || undefined;
}
