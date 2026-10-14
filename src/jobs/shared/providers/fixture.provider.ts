import { Injectable } from '@nestjs/common';
import {
  JobProvider,
  ProviderSearchFilter,
} from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import { FIXTURE_JOBS, FixtureJob } from './fixture-jobs.data';
import { httpUrlOrEmpty } from './safe-url.util';

/** Source id of every listing the fixture provider returns. */
export const FIXTURE_SOURCE = 'fixture';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Points per query token found in the title and in the description. */
const TITLE_HIT_POINTS = 3;
const DESCRIPTION_HIT_POINTS = 1;

/** Query words too common to say anything about the job. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'at',
  'for',
  'in',
  'job',
  'jobs',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

/** Lowercase word tokens; keeps `+` and `#` so "c++" and "c#" survive. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

/**
 * Dev-only provider serving static postings from {@link FIXTURE_JOBS}.
 *
 * Registered when `JOBS_FIXTURE_PROVIDER=true` outside production, so the
 * Jobs For You flow can be tested without calling a real job board. Search
 * is a simple token match: each distinct query token scores 3 points when it
 * appears in the title and 1 point when it appears in the description.
 * Postings are returned best score first; a query with no hits returns an
 * empty list.
 * `filters.remote` narrows the results; a search Location is not a
 * supported filter (every Location would get the same postings), so it
 * never reaches this provider or splits its query-log entries.
 */
@Injectable()
export class FixtureJobProvider implements JobProvider {
  readonly source = FIXTURE_SOURCE;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = ['remote'];

  search(query: SearchQuery): Promise<JobListing[]> {
    const tokens = [...new Set(tokenize(query.query ?? ''))];
    if (tokens.length === 0) {
      return Promise.resolve([]);
    }

    const wantRemote = query.filters?.remote;
    const now = Date.now();

    const ranked = FIXTURE_JOBS.map((job, index) => ({
      job,
      index,
      score: this.score(job, tokens),
    }))
      .filter(({ job, score }) => {
        if (score === 0) {
          return false;
        }
        return wantRemote === undefined || job.isRemote === wantRemote;
      })
      .sort((a, b) => b.score - a.score || a.index - b.index);

    return Promise.resolve(ranked.map(({ job }) => this.toListing(job, now)));
  }

  getJob(externalId: string): Promise<JobListing | null> {
    const job = FIXTURE_JOBS.find((candidate) => candidate.id === externalId);
    return Promise.resolve(job ? this.toListing(job, Date.now()) : null);
  }

  private score(job: FixtureJob, tokens: string[]): number {
    const titleTokens = new Set(tokenize(job.title));
    const descriptionTokens = new Set(tokenize(job.description));

    return tokens.reduce(
      (total, token) =>
        total +
        (titleTokens.has(token) ? TITLE_HIT_POINTS : 0) +
        (descriptionTokens.has(token) ? DESCRIPTION_HIT_POINTS : 0),
      0,
    );
  }

  private toListing(job: FixtureJob, now: number): JobListing {
    return {
      id: job.id,
      title: job.title,
      company: job.company,
      description: job.description,
      url: httpUrlOrEmpty(job.url),
      location: job.location,
      isRemote: job.isRemote,
      employmentType: job.employmentType,
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      salaryCurrency: job.salaryCurrency,
      postedDate: new Date(now - job.postedDaysAgo * DAY_MS),
      source: FIXTURE_SOURCE,
    };
  }
}
