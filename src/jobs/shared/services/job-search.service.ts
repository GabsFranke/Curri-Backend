import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import { JobProvider } from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  JobSearchOptions,
  JobSearchPostFilters,
  JobSearchProviderFailure,
  JobSearchResponse,
  MAX_PAGE_SIZE,
  toMatchTier,
} from '../../types/job-search.types';
import { DeduplicationService } from '../providers/deduplication.service';
import { ProviderRegistry } from '../providers/provider-registry';

/**
 * Matches a *location* that indicates a remote position.
 *
 * Location strings are written to describe where the work happens, so the
 * looser vocabulary ("anywhere", "distributed") is safe here.
 */
const REMOTE_LOCATION_PATTERN =
  /\b(remote|anywhere|work\s*from\s*home|wfh|distributed|telecommute)\b/i;

/**
 * Matches a *title* that indicates a remote position.
 *
 * Deliberately narrower than {@link REMOTE_LOCATION_PATTERN}: in a job title
 * these words are usually describing the work, not the arrangement. "Senior
 * Distributed Systems Engineer" and "Remote Sensing Engineer" are on-site roles
 * that the location vocabulary would misread, so `distributed` and a bare
 * `remote` are excluded and only explicit arrangement phrasing counts.
 */
const REMOTE_TITLE_PATTERN =
  /(\bremote\s*(-|\s)?\s*(role|position|job|based|first|friendly|only)\b|\(\s*remote\s*\)|\bwork\s*from\s*home\b|\bwfh\b|\btelecommute\b|\b100%\s*remote\b|\bfully\s*remote\b)/i;

/** A single unit of fan-out work: one query against one provider. */
interface FanOutTask {
  provider: JobProvider;
  providerName: string;
  query: SearchQuery;
}

/**
 * Core job search orchestrator for the "Jobs For You" feature.
 *
 * Fans every query out to every registered {@link JobProvider} concurrently,
 * then aggregates the results:
 *
 * 1. **Fan-out** — `queries × providers` concurrent calls via
 *    `Promise.allSettled`, each guarded by a timeout.
 * 2. **Degradation** — a failing or hanging provider is logged and skipped;
 *    the remaining results are still returned with `degraded: true`.
 * 3. **Deduplication** — cross-provider duplicates are merged by
 *    {@link DeduplicationService}.
 * 4. **Hidden jobs** — listings the user has dismissed are removed when a
 *    `userId` is supplied.
 * 5. **Post-search filters** — remote, salary range, source and match tier.
 * 6. **Pagination** — `offset`/`limit`, clamped to {@link MAX_PAGE_SIZE}.
 *
 * Result ordering is the providers' own relevance ordering, preserved by
 * registration order then by query order. The service deliberately does not
 * re-sort: providers rank by relevance to the query, and there is no
 * cross-provider relevance signal that would beat that ranking. Callers that
 * want date or match ordering sort the returned page themselves.
 *
 * @example
 * ```typescript
 * const { jobs, total, degraded } = await jobSearchService.search(
 *   [{ query: 'react developer' }, { query: 'frontend engineer remote' }],
 *   'auth0|123',
 *   { filters: { remote: true, salaryMin: 100_000 }, offset: 0, limit: 20 },
 * );
 * ```
 */
@Injectable()
export class JobSearchService {
  constructor(
    private readonly providerRegistry: ProviderRegistry,
    private readonly deduplicationService: DeduplicationService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Runs every query against every registered provider and returns one
   * aggregated, deduplicated, filtered page of listings.
   *
   * Never throws for provider-level problems — a provider that fails, returns
   * garbage or hangs is dropped from the aggregate and reported through
   * {@link JobSearchResponse.degraded} and
   * {@link JobSearchResponse.failures}.
   *
   * @param queries - Search queries. Blank queries are ignored. Each query's
   *   own `filters` are forwarded to the provider API; post-search filters
   *   live in `options.filters`.
   * @param userId - Auth0 user id. When supplied, listings the user has hidden
   *   are excluded.
   * @param options - Filters, pagination and timeout overrides.
   *
   * @remarks
   * The issue specifies `search(queries, userId?): Promise<JobListing[]>`.
   * A bare array cannot express the total count a paginated caller needs, nor
   * signal that results are partial because a provider failed — both are
   * required by the public and dashboard search endpoints. The listings are on
   * {@link JobSearchResponse.jobs}.
   */
  async search(
    queries: SearchQuery[],
    userId?: string,
    options?: JobSearchOptions,
  ): Promise<JobSearchResponse> {
    const { offset, limit } = this.resolvePagination(options);
    const validQueries = this.validQueries(queries);

    if (validQueries.length === 0) {
      this.logger.warn('Job search called with no usable queries');
      return this.emptyResponse(offset, limit);
    }

    const providers = this.providerRegistry.getAll();
    if (providers.length === 0) {
      this.logger.error('Job search called with no registered providers');
      // Reported as degraded, not as a healthy empty result: "the app is
      // misconfigured" and "nothing matched your search" must not look alike
      // to the caller.
      return {
        ...this.emptyResponse(offset, limit),
        degraded: true,
        failures: [
          {
            provider: 'none',
            query: '',
            reason: 'No job providers are registered',
          },
        ],
      };
    }

    const tasks: FanOutTask[] = [];
    for (const provider of providers) {
      for (const query of validQueries) {
        tasks.push({
          provider,
          providerName: provider.constructor.name,
          query,
        });
      }
    }

    this.logger.log(
      `Job search fan-out: ${validQueries.length} queries × ${providers.length} providers = ${tasks.length} concurrent calls`,
    );

    const timeoutMs = options?.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    const settled = await Promise.allSettled(
      tasks.map((task) => this.runTask(task, timeoutMs)),
    );

    const listings: JobListing[] = [];
    const failures: JobSearchProviderFailure[] = [];

    settled.forEach((outcome, index) => {
      const task = tasks[index];

      if (outcome.status === 'rejected') {
        const reason = this.describeError(outcome.reason);
        failures.push({
          provider: task.providerName,
          query: task.query.query,
          reason,
        });
        this.logger.warn(
          `Provider ${task.providerName} failed for query "${task.query.query}": ${reason} — continuing with degraded results`,
        );
        return;
      }

      if (!Array.isArray(outcome.value)) {
        failures.push({
          provider: task.providerName,
          query: task.query.query,
          reason: 'Provider returned a non-array result',
        });
        this.logger.warn(
          `Provider ${task.providerName} returned a non-array result for query "${task.query.query}" — ignoring`,
        );
        return;
      }

      listings.push(...outcome.value.filter((listing) => !!listing));
    });

    const deduplicated = this.deduplicationService.deduplicate(listings);
    const visible = await this.excludeHiddenJobs(deduplicated, userId);
    const filtered = this.applyFilters(visible, options);

    this.logger.log(
      `Job search results: ${listings.length} raw → ${deduplicated.length} unique → ${visible.length} visible → ${filtered.length} after filters (${failures.length} provider failures)`,
    );

    return {
      jobs: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit,
      hasMore: offset + limit < filtered.length,
      degraded: failures.length > 0,
      failures,
    };
  }

  /**
   * Applies post-search filters to already-aggregated listings.
   *
   * Exposed separately so callers that have cached listings (or have just
   * scored them) can re-filter without re-hitting provider APIs.
   *
   * @param listings - Listings to narrow.
   * @param options - Filters plus the optional match-score resolver.
   */
  applyFilters(
    listings: JobListing[],
    options?: JobSearchOptions,
  ): JobListing[] {
    const filters = options?.filters;
    if (!filters) {
      return listings;
    }

    let result = listings;

    if (filters.remote !== undefined) {
      const wantRemote = filters.remote;
      result = result.filter((job) => this.isRemoteListing(job) === wantRemote);
    }

    if (filters.sources && filters.sources.length > 0) {
      const wanted = new Set(
        filters.sources.map((source) => source.trim().toLowerCase()),
      );
      result = result.filter((job) =>
        this.sourcesOf(job).some((source) => wanted.has(source)),
      );
    }

    if (this.hasSalaryFilter(filters)) {
      result = result.filter((job) => this.matchesSalary(job, filters));
    }

    if (filters.matchTier) {
      result = this.filterByMatchTier(result, options);
    }

    return result;
  }

  /**
   * Removes listings the user has permanently hidden.
   *
   * A hidden-job lookup failure degrades to showing everything rather than
   * failing the search: a stale dismissal reappearing is a far smaller cost
   * than an empty job board.
   *
   * @param listings - Deduplicated listings.
   * @param userId - Auth0 user id. Omitted for the public (unauthenticated)
   *   board, where nothing is hidden.
   */
  private async excludeHiddenJobs(
    listings: JobListing[],
    userId?: string,
  ): Promise<JobListing[]> {
    if (!userId || listings.length === 0) {
      return listings;
    }

    // Narrow the lookup to the external ids actually in hand. A user who has
    // dismissed thousands of jobs would otherwise transfer their whole hidden
    // set on every search just to filter one page of candidates.
    const candidateIds = [
      ...new Set(
        listings.flatMap((job) =>
          this.sourceIdPairs(job).map(([, externalId]) => externalId),
        ),
      ),
    ];

    if (candidateIds.length === 0) {
      return listings;
    }

    let hiddenKeys: Set<string>;
    try {
      const hidden = await this.prisma.hiddenJob.findMany({
        where: {
          auth0_user_id: userId,
          external_job_id: { in: candidateIds },
        },
        select: { source: true, external_job_id: true },
      });
      hiddenKeys = new Set(
        hidden.map((row) => this.hiddenKey(row.source, row.external_job_id)),
      );
    } catch (error) {
      this.logger.error(
        `Failed to load hidden jobs for user ${userId}: ${this.describeError(error)} — returning unfiltered results`,
        error instanceof Error ? error.stack : undefined,
      );
      return listings;
    }

    if (hiddenKeys.size === 0) {
      return listings;
    }

    const visible = listings.filter(
      (job) =>
        !this.sourceIdPairs(job).some(([source, externalId]) =>
          hiddenKeys.has(this.hiddenKey(source, externalId)),
        ),
    );

    const removed = listings.length - visible.length;
    if (removed > 0) {
      this.logger.log(`Excluded ${removed} hidden job(s) for user ${userId}`);
    }

    return visible;
  }

  /**
   * Runs one provider/query pair, rejecting if the provider exceeds the
   * timeout.
   *
   * `Promise.allSettled` waits for every task, so an unbounded provider call
   * would stall the whole search. The timer is always cleared so a fast
   * provider never holds the event loop open.
   */
  private async runTask(
    task: FanOutTask,
    timeoutMs: number,
  ): Promise<JobListing[]> {
    let timer: NodeJS.Timeout | undefined;

    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(new Error(`Provider did not respond within ${timeoutMs}ms`)),
        timeoutMs,
      );
    });

    try {
      return await Promise.race([
        Promise.resolve().then(() => task.provider.search(task.query)),
        timeout,
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Infers whether a listing is remote from its location and title text.
   *
   * The normalized {@link JobListing} carries no remote boolean — providers
   * fold remoteness into the location string (the JSearch adapter prefixes
   * `"Remote"`), so text inference is the only signal available without
   * changing the provider contract.
   */
  private isRemoteListing(job: JobListing): boolean {
    return (
      REMOTE_LOCATION_PATTERN.test(job.location ?? '') ||
      REMOTE_TITLE_PATTERN.test(job.title ?? '')
    );
  }

  /** Every source a listing is attributable to, lowercased. */
  private sourcesOf(job: JobListing): string[] {
    const sources = job.sourceTags?.length ? job.sourceTags : [job.source];
    return sources
      .filter((source): source is string => typeof source === 'string')
      .map((source) => source.trim().toLowerCase());
  }

  /**
   * Every `(source, external job id)` identity this listing is known by.
   *
   * A merged listing keeps only the surviving provider's `id`, so pairing every
   * source tag with that one id would look for the job under ids the other
   * providers never issued. {@link JobListing.sourceIds} carries the real per
   * source ids; it is the authority whenever present, and the `source`/`id`
   * pair is the fallback for listings that never went through deduplication.
   */
  private sourceIdPairs(job: JobListing): Array<[string, string]> {
    const pairs = new Map<string, string>();

    if (job.sourceIds) {
      for (const [source, externalId] of Object.entries(job.sourceIds)) {
        if (typeof externalId === 'string' && externalId) {
          pairs.set(source.trim().toLowerCase(), externalId);
        }
      }
    }

    if (pairs.size === 0 && typeof job.id === 'string' && job.id) {
      for (const source of this.sourcesOf(job)) {
        pairs.set(source, job.id);
      }
    }

    return [...pairs.entries()];
  }

  /** Composite key matching the `HiddenJob` unique constraint. */
  private hiddenKey(source: string, externalJobId: string): string {
    return `${source.trim().toLowerCase()}:${externalJobId}`;
  }

  private hasSalaryFilter(filters: JobSearchPostFilters): boolean {
    return (
      typeof filters.salaryMin === 'number' ||
      typeof filters.salaryMax === 'number'
    );
  }

  /**
   * Overlap test between the listing's salary range and the requested range.
   *
   * Listings with no salary data at all are excluded while a salary filter is
   * active: a user who asks for "at least $100k" is stating a requirement, and
   * a listing that cannot be shown to meet it does not meet it.
   */
  private matchesSalary(
    job: JobListing,
    filters: JobSearchPostFilters,
  ): boolean {
    const jobMin =
      typeof job.salaryMin === 'number' ? job.salaryMin : undefined;
    const jobMax =
      typeof job.salaryMax === 'number' ? job.salaryMax : undefined;

    if (jobMin === undefined && jobMax === undefined) {
      return false;
    }

    const effectiveMax = jobMax ?? jobMin!;
    const effectiveMin = jobMin ?? jobMax!;

    if (
      typeof filters.salaryMin === 'number' &&
      effectiveMax < filters.salaryMin
    ) {
      return false;
    }

    if (
      typeof filters.salaryMax === 'number' &&
      effectiveMin > filters.salaryMax
    ) {
      return false;
    }

    return true;
  }

  /**
   * Narrows listings to a single match tier using the caller-supplied score
   * resolver.
   *
   * Search runs before — and independently of — the (token-metered) matching
   * step, so this service holds no scores of its own. Without a resolver the
   * filter cannot be honoured, and silently returning everything would show
   * "weak" matches under a "strong matches only" filter, so the filter is
   * skipped loudly instead.
   */
  private filterByMatchTier(
    listings: JobListing[],
    options?: JobSearchOptions,
  ): JobListing[] {
    const tier = options?.filters?.matchTier;
    const resolver = options?.matchScoreResolver;

    if (!tier) {
      return listings;
    }

    if (!resolver) {
      this.logger.warn(
        `matchTier filter "${tier}" requested without a matchScoreResolver — skipping tier filter`,
      );
      return listings;
    }

    return listings.filter((job) => {
      const score = resolver(job);
      if (typeof score !== 'number' || Number.isNaN(score)) {
        return false;
      }
      return toMatchTier(score) === tier;
    });
  }

  /**
   * Drops queries that would send an empty search to a provider, and collapses
   * exact repeats.
   *
   * Repeats are worth removing rather than tolerating: provider calls are
   * metered, and two identical queries buy two billed calls whose results
   * deduplication then throws away. Queries differing only in `filters` or
   * `providerConfig` return different results, so they are kept apart.
   */
  private validQueries(queries: SearchQuery[]): SearchQuery[] {
    if (!Array.isArray(queries)) {
      return [];
    }

    const seen = new Set<string>();
    const unique: SearchQuery[] = [];

    for (const query of queries) {
      if (typeof query?.query !== 'string' || query.query.trim() === '') {
        continue;
      }

      const key = JSON.stringify([
        query.query.trim().toLowerCase(),
        query.filters ?? null,
        query.providerConfig ?? null,
      ]);

      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      unique.push(query);
    }

    return unique;
  }

  /** Normalizes and clamps pagination inputs. */
  private resolvePagination(options?: JobSearchOptions): {
    offset: number;
    limit: number;
  } {
    const rawOffset = options?.offset;
    const rawLimit = options?.limit;

    const offset =
      typeof rawOffset === 'number' && Number.isFinite(rawOffset)
        ? Math.max(0, Math.floor(rawOffset))
        : 0;

    const limit =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(rawLimit)))
        : DEFAULT_PAGE_SIZE;

    return { offset, limit };
  }

  private emptyResponse(offset: number, limit: number): JobSearchResponse {
    return {
      jobs: [],
      total: 0,
      offset,
      limit,
      hasMore: false,
      degraded: false,
      failures: [],
    };
  }

  private describeError(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    return 'Unknown error';
  }
}
