import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import { JobProvider } from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  JobAggregateOptions,
  JobAggregateResult,
  JobPage,
  JobRef,
  JobSearchOptions,
  JobSearchPostFilters,
  JobSearchProviderFailure,
  JobSearchResponse,
  JobSort,
  MAX_PAGE_SIZE,
  ProviderFailureReason,
  ResolveJobsOptions,
  ResolveJobsResult,
  toMatchTier,
} from '../../types/job-search.types';
import { JobListingCacheService } from '../cache/job-listing-cache.service';
import {
  JobProviderError,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../errors/job-errors';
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

/** Maximum concurrent `provider.getJob` calls made by {@link JobSearchService.resolveJobs}. */
const RESOLVE_CONCURRENCY = 4;

/**
 * Per-user provider budget: at most this many provider requests per user in
 * one {@link PROVIDER_BUDGET_WINDOW_MS} window (search cache misses and job
 * lookups made on the user's behalf). Cached results never count.
 */
export const PROVIDER_BUDGET_MAX_CALLS = 60;
export const PROVIDER_BUDGET_WINDOW_MS = 10 * 60 * 1000;

/**
 * Most users whose budget is tracked at once. Past it the least recently
 * active user is forgotten (their budget starts over), so memory stays
 * bounded.
 */
export const PROVIDER_BUDGET_MAX_USERS = 10_000;

/** Provider requests one user has made in their current budget window. */
interface ProviderBudget {
  windowStart: number;
  used: number;
}

/** A single unit of fan-out work: one query against one provider. */
interface FanOutTask {
  provider: JobProvider;
  query: SearchQuery;
}

/**
 * Core job search orchestrator for the "Jobs For You" feature.
 *
 * Fans every query out to every registered {@link JobProvider} concurrently,
 * then aggregates the results:
 *
 * 1. **Fan-out**: `queries × providers` concurrent calls via
 *    `Promise.allSettled`, each guarded by a timeout. A call whose
 *    (provider, query) pair was answered in the last 15 minutes is served
 *    from {@link JobListingCacheService} instead (unless `refresh`).
 * 2. **Degradation**: a provider that throws or hangs is logged and skipped;
 *    the remaining results are still returned with `degraded: true`.
 * 3. **Deduplication**: cross-provider duplicates are merged by
 *    {@link DeduplicationService}, and the merged listings are indexed in the
 *    listing cache so job refs can be resolved later.
 * 4. **Hidden jobs**: listings the user has dismissed are removed when a
 *    `userId` is supplied.
 * 5. **Post-search filters**: remote, salary range, source and match tier.
 * 6. **Sort**: provider relevance (default), date, or stored match score.
 * 7. **Pagination**: `offset`/`limit`, clamped to {@link MAX_PAGE_SIZE}.
 *
 * Steps 1 to 4 are {@link aggregate}; callers that need to filter or sort
 * with their own data (for example stored match scores) can run the steps
 * separately with {@link applyFilters}, {@link sortListings} and
 * {@link paginate}.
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
  /** Provider budgets by user id, least recently active first. */
  private readonly providerBudgets = new Map<string, ProviderBudget>();
  private lastBudgetSweep = 0;

  constructor(
    private readonly providerRegistry: ProviderRegistry,
    private readonly deduplicationService: DeduplicationService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly listingCache: JobListingCacheService,
  ) {}

  /**
   * Runs every query against every registered provider and returns one
   * aggregated, deduplicated, filtered, sorted page of listings.
   *
   * Never throws for provider-level problems: a provider that fails, returns
   * garbage or hangs is dropped from the aggregate and reported through
   * {@link JobSearchResponse.degraded} and
   * {@link JobSearchResponse.failures}.
   *
   * @param queries - Search queries. Blank queries are ignored. Each query's
   *   own `filters` are forwarded to the provider API; post-search filters
   *   live in `options.filters`.
   * @param userId - Auth0 user id. When supplied, listings the user has hidden
   *   are excluded.
   * @param options - Filters, sort, pagination, cache bypass and timeout
   *   overrides.
   *
   * @remarks
   * The issue specifies `search(queries, userId?): Promise<JobListing[]>`.
   * A bare array cannot express the total count a paginated caller needs, nor
   * signal that results are partial because a provider failed; both are
   * required by the public and dashboard search endpoints. The listings are on
   * {@link JobSearchResponse.jobs}.
   */
  async search(
    queries: SearchQuery[],
    userId?: string,
    options?: JobSearchOptions,
  ): Promise<JobSearchResponse> {
    const { listings, degraded, failures } = await this.aggregate(
      queries,
      userId,
      {
        refresh: options?.refresh,
        providerTimeoutMs: options?.providerTimeoutMs,
      },
    );

    const filtered = this.applyFilters(listings, options);
    const sorted = this.sortListings(
      filtered,
      options?.sort,
      options?.matchScoreResolver,
    );

    if (listings.length > 0) {
      this.logger.log(
        `Job search: ${listings.length} visible -> ${filtered.length} after filters`,
      );
    }

    return {
      ...this.paginate(sorted, options?.offset, options?.limit),
      degraded,
      failures,
    };
  }

  /**
   * Fan-out, deduplication and hidden-job exclusion, without filters,
   * sorting or pagination.
   *
   * Provider results are read from the 15-minute search cache unless
   * `options.refresh` is set; only successful provider results are written
   * back. Every deduplicated listing (hidden or not) is indexed in the
   * listing cache for later ref resolution.
   *
   * @param queries - Search queries; blank and repeated queries are dropped.
   * @param userId - When supplied, the user's hidden jobs are excluded and
   *   the provider calls this search needs count toward the user's budget.
   * @param options - Cache bypass and per-call timeout.
   * @throws ProviderBudgetExceededError when the cache misses would exceed
   *   the user's provider budget (no provider call is made)
   */
  async aggregate(
    queries: SearchQuery[],
    userId?: string,
    options: JobAggregateOptions = {},
  ): Promise<JobAggregateResult> {
    const validQueries = this.validQueries(queries);

    if (validQueries.length === 0) {
      this.logger.warn('Job search called with no usable queries');
      return { listings: [], degraded: false, failures: [] };
    }

    const providers = this.providerRegistry.getAll();
    if (providers.length === 0) {
      this.logger.error('Job search called with no registered providers');
      // Reported as degraded, not as a healthy empty result: "the app is
      // misconfigured" and "nothing matched your search" must not look alike
      // to the caller.
      return {
        listings: [],
        degraded: true,
        failures: [
          {
            provider: 'none',
            query: '',
            reason: 'not_configured',
          },
        ],
      };
    }

    const tasks: FanOutTask[] = [];
    for (const provider of providers) {
      for (const query of validQueries) {
        tasks.push({ provider, query });
      }
    }

    this.logger.log(
      `Job search fan-out: ${validQueries.length} queries × ${providers.length} providers = ${tasks.length} calls${options.refresh ? ' (cache bypassed)' : ''}`,
    );

    const timeoutMs = options.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    const cachedResults = tasks.map((task) =>
      options.refresh === true
        ? undefined
        : this.listingCache.getSearchResults(task.provider.source, task.query),
    );
    this.reserveProviderCalls(
      userId,
      cachedResults.filter((cached) => !cached).length,
    );
    const settled = await Promise.allSettled(
      tasks.map((task, index) =>
        this.runTask(task, timeoutMs, cachedResults[index]),
      ),
    );

    const listings: JobListing[] = [];
    const failures: JobSearchProviderFailure[] = [];

    settled.forEach((outcome, index) => {
      const { provider, query } = tasks[index];

      if (outcome.status === 'rejected') {
        failures.push({
          provider: provider.source,
          query: query.query,
          reason: failureReason(outcome.reason),
        });
        this.logger.warn(
          `Provider ${provider.source} failed for query "${query.query}": ${this.describeError(outcome.reason)}; continuing with degraded results`,
        );
        return;
      }

      if (!Array.isArray(outcome.value)) {
        failures.push({
          provider: provider.source,
          query: query.query,
          reason: 'unavailable',
        });
        this.logger.warn(
          `Provider ${provider.source} returned a non-array result for query "${query.query}"; ignoring`,
        );
        return;
      }

      listings.push(...outcome.value.filter((listing) => !!listing));
    });

    const deduplicated = this.deduplicationService.deduplicate(listings);
    this.listingCache.putListings(deduplicated);
    const visible = await this.excludeHiddenJobs(deduplicated, userId);

    this.logger.log(
      `Job search results: ${listings.length} raw -> ${deduplicated.length} unique -> ${visible.length} visible (${failures.length} provider failures)`,
    );

    return {
      listings: visible,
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
   * Orders listings.
   *
   * - `relevance` (default): returns the input unchanged (provider order).
   * - `date`: newest `postedDate` first; listings without a valid date last.
   * - `match`: highest resolver score first; unscored listings last. Without
   *   a resolver the input is returned unchanged and a warning is logged.
   *
   * Sorting is stable, so ties keep provider order. The input array is never
   * mutated.
   */
  sortListings(
    listings: JobListing[],
    sort: JobSort = 'relevance',
    matchScoreResolver?: (job: JobListing) => number | undefined,
  ): JobListing[] {
    if (sort === 'date') {
      return [...listings].sort((a, b) =>
        compareDescending(postedTime(a), postedTime(b)),
      );
    }

    if (sort === 'match') {
      if (!matchScoreResolver) {
        this.logger.warn(
          'match sort requested without a matchScoreResolver; keeping relevance order',
        );
        return listings;
      }
      const scores = new Map(
        listings.map((job) => [job, validScore(matchScoreResolver(job))]),
      );
      return [...listings].sort((a, b) =>
        compareDescending(scores.get(a), scores.get(b)),
      );
    }

    return listings;
  }

  /**
   * Cuts one page out of already-filtered and sorted listings.
   *
   * `offset` is clamped to a non-negative integer (default 0) and `limit` to
   * 1..{@link MAX_PAGE_SIZE} (default {@link DEFAULT_PAGE_SIZE}).
   */
  paginate(listings: JobListing[], offset?: number, limit?: number): JobPage {
    const page = this.resolvePagination(offset, limit);

    return {
      jobs: listings.slice(page.offset, page.offset + page.limit),
      total: listings.length,
      offset: page.offset,
      limit: page.limit,
      hasMore: page.offset + page.limit < listings.length,
    };
  }

  /**
   * Looks one job up by its source and external id: listing cache first,
   * then the provider's `getJob`. A provider hit is added to the listing
   * cache.
   *
   * @param options - `userId` makes a provider call count toward that
   *   user's budget
   * @returns The listing, or `null` when the provider does not know the id
   * @throws UnknownJobSourceError when no provider is registered for `source`
   * @throws ProviderBudgetExceededError when the user's budget is spent
   * @throws JobProviderError when the provider call fails or times out
   */
  async getJob(
    source: string,
    id: string,
    options: { providerTimeoutMs?: number; userId?: string } = {},
  ): Promise<JobListing | null> {
    const provider = this.providerRegistry.get(source);
    if (!provider) {
      throw new UnknownJobSourceError(source);
    }

    const cached = this.listingCache.getListing(provider.source, id);
    if (cached) {
      return cached;
    }
    this.reserveProviderCalls(options.userId, 1);

    let job: JobListing | null;
    try {
      job = await this.withTimeout(
        provider.source,
        (signal) => provider.getJob(id, { signal }),
        options.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      );
    } catch (error) {
      if (error instanceof JobProviderError) {
        throw error;
      }
      throw new JobProviderError(
        provider.source,
        'http',
        this.describeError(error),
        { cause: error },
      );
    }

    if (!job) {
      return null;
    }

    this.listingCache.putListings([job]);
    return job;
  }

  /**
   * Resolves job refs to listings, from the listing cache and then (unless
   * `allowProviderFetch` is `false`) from the providers, at most
   * {@link RESOLVE_CONCURRENCY} provider calls at a time.
   *
   * Refs with an unknown source, refs nobody knows, and refs whose provider
   * call failed all end up in `missing`. Repeated refs are looked up once,
   * and two refs that resolve to the same merged listing yield it once in
   * `found`.
   *
   * @throws ProviderBudgetExceededError when `options.userId` is set and the
   *   cache misses would exceed that user's provider budget (no provider
   *   call is made)
   */
  async resolveJobs(
    refs: JobRef[],
    options: ResolveJobsOptions = {},
  ): Promise<ResolveJobsResult> {
    const allowProviderFetch = options.allowProviderFetch !== false;

    const uniqueRefs: JobRef[] = [];
    const seenRefs = new Set<string>();
    for (const ref of refs ?? []) {
      if (typeof ref?.source !== 'string' || typeof ref.jobId !== 'string') {
        continue;
      }
      const key = `${ref.source.trim().toLowerCase()}:${ref.jobId}`;
      if (!seenRefs.has(key)) {
        seenRefs.add(key);
        uniqueRefs.push(ref);
      }
    }

    const resolved: Array<JobListing | null> = uniqueRefs.map(() => null);
    const toFetch: number[] = [];

    uniqueRefs.forEach((ref, index) => {
      const provider = this.providerRegistry.get(ref.source);
      if (!provider) {
        return;
      }
      const cached = this.listingCache.getListing(provider.source, ref.jobId);
      if (cached) {
        resolved[index] = cached;
      } else if (allowProviderFetch) {
        toFetch.push(index);
      }
    });
    this.reserveProviderCalls(options.userId, toFetch.length);

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < toFetch.length) {
        const index = toFetch[next++];
        const ref = uniqueRefs[index];
        try {
          resolved[index] = await this.getJob(ref.source, ref.jobId);
        } catch (error) {
          this.logger.warn(
            `Could not resolve job ${ref.source}:${ref.jobId}: ${this.describeError(error)}`,
          );
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(RESOLVE_CONCURRENCY, toFetch.length) },
        worker,
      ),
    );

    const found: JobListing[] = [];
    const missing: JobRef[] = [];
    const seenListings = new Set<JobListing>();

    uniqueRefs.forEach((ref, index) => {
      const job = resolved[index];
      if (!job) {
        missing.push(ref);
        return;
      }
      if (!seenListings.has(job)) {
        seenListings.add(job);
        found.push(job);
      }
    });

    return { found, missing };
  }

  /** Source ids of the registered providers, in registration order. */
  getRegisteredSources(): string[] {
    return this.providerRegistry.getSources();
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
        `Failed to load hidden jobs for user ${userId}: ${this.describeError(error)}; returning unfiltered results`,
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
   * Runs one provider/query pair, or returns its search cache hit.
   *
   * Only successful array results are cached, so a failure or a malformed
   * response is retried on the next search.
   */
  private async runTask(
    task: FanOutTask,
    timeoutMs: number,
    cached: JobListing[] | undefined,
  ): Promise<JobListing[]> {
    const { provider, query } = task;

    if (cached) {
      this.logger.debug(
        `Search cache hit: ${provider.source} "${query.query}" (${cached.length} listings)`,
      );
      return cached;
    }

    const listings = await this.withTimeout(
      provider.source,
      (signal) => provider.search(query, { signal }),
      timeoutMs,
    );

    if (Array.isArray(listings)) {
      this.listingCache.setSearchResults(
        provider.source,
        query,
        listings.filter((listing) => !!listing),
      );
    }

    return listings;
  }

  /**
   * Counts `calls` provider requests against the user's budget, or throws
   * {@link ProviderBudgetExceededError} (counting nothing) when they would
   * exceed it. Anonymous calls (no `userId`) are not budgeted here; the
   * public endpoints are rate limited per client instead.
   */
  private reserveProviderCalls(
    userId: string | undefined,
    calls: number,
  ): void {
    if (!userId || calls <= 0) {
      return;
    }

    const now = Date.now();
    this.sweepProviderBudgets(now);

    const current = this.providerBudgets.get(userId);
    const budget =
      current && now - current.windowStart < PROVIDER_BUDGET_WINDOW_MS
        ? current
        : { windowStart: now, used: 0 };

    if (budget.used + calls > PROVIDER_BUDGET_MAX_CALLS) {
      const retryAfterMs = budget.windowStart + PROVIDER_BUDGET_WINDOW_MS - now;
      this.logger.warn(
        `Provider budget exceeded for user ${userId}: ${budget.used} of ${PROVIDER_BUDGET_MAX_CALLS} calls used, ${calls} more requested`,
      );
      throw new ProviderBudgetExceededError(Math.ceil(retryAfterMs / 1000));
    }

    budget.used += calls;
    // Re-insert so the map stays ordered by last activity.
    this.providerBudgets.delete(userId);
    this.providerBudgets.set(userId, budget);
  }

  /**
   * Drops expired budgets (at most once per window) and, past
   * {@link PROVIDER_BUDGET_MAX_USERS}, the least recently active ones.
   */
  private sweepProviderBudgets(now: number): void {
    if (now - this.lastBudgetSweep >= PROVIDER_BUDGET_WINDOW_MS) {
      this.lastBudgetSweep = now;
      for (const [userId, budget] of this.providerBudgets) {
        if (now - budget.windowStart >= PROVIDER_BUDGET_WINDOW_MS) {
          this.providerBudgets.delete(userId);
        }
      }
    }
    for (const userId of this.providerBudgets.keys()) {
      if (this.providerBudgets.size < PROVIDER_BUDGET_MAX_USERS) {
        break;
      }
      this.providerBudgets.delete(userId);
    }
  }

  /**
   * Rejects with a `timeout` {@link JobProviderError} if the provider call
   * does not settle in time, and aborts the signal handed to the call so the
   * provider stops its request and any retries.
   *
   * `Promise.allSettled` waits for every task, so an unbounded provider call
   * would stall the whole search. The timer is always cleared so a fast
   * provider never holds the event loop open.
   */
  private async withTimeout<T>(
    source: string,
    call: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const controller = new AbortController();

    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new JobProviderError(
            source,
            'timeout',
            `Provider did not respond within ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);
    });

    try {
      return await Promise.race([
        Promise.resolve().then(() => call(controller.signal)),
        timeout,
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Whether a listing is remote.
   *
   * The provider's own {@link JobListing.isRemote} flag wins when present.
   * Otherwise remoteness is inferred from the location and title text:
   * providers without a flag fold it into the location string.
   */
  private isRemoteListing(job: JobListing): boolean {
    if (typeof job.isRemote === 'boolean') {
      return job.isRemote;
    }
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
   * source ids. The listing's own `source`/`id` pair is always included too,
   * and without `sourceIds` every source tag is paired with `id` (listings
   * that never went through deduplication).
   */
  private sourceIdPairs(job: JobListing): Array<[string, string]> {
    const pairs = new Map<string, [string, string]>();
    const add = (source: unknown, externalId: unknown): boolean => {
      if (typeof source !== 'string' || !source.trim()) return false;
      if (typeof externalId !== 'string' || !externalId) return false;
      const normalized = source.trim().toLowerCase();
      pairs.set(this.hiddenKey(normalized, externalId), [
        normalized,
        externalId,
      ]);
      return true;
    };

    add(job.source, job.id);
    let hasSourceIds = false;
    for (const [source, externalId] of Object.entries(job.sourceIds ?? {})) {
      hasSourceIds = add(source, externalId) || hasSourceIds;
    }
    if (!hasSourceIds) {
      for (const source of this.sourcesOf(job)) {
        add(source, job.id);
      }
    }

    return [...pairs.values()];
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
   * Search runs before (and independently of) the token-metered matching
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
        `matchTier filter "${tier}" requested without a matchScoreResolver; skipping tier filter`,
      );
      return listings;
    }

    return listings.filter((job) => {
      const score = validScore(resolver(job));
      return score !== undefined && toMatchTier(score) === tier;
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
  private resolvePagination(
    rawOffset?: number,
    rawLimit?: number,
  ): {
    offset: number;
    limit: number;
  } {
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

/**
 * Client-facing code for a failed provider call. The full error goes to the
 * logs only, so upstream messages never reach a response.
 */
function failureReason(error: unknown): ProviderFailureReason {
  if (error instanceof JobProviderError) {
    if (
      error.kind === 'timeout' ||
      error.kind === 'rate_limited' ||
      error.kind === 'not_configured'
    ) {
      return error.kind;
    }
  }
  return 'unavailable';
}

/** A usable 0-100 score, or `undefined` for missing and NaN values. */
function validScore(score: number | undefined): number | undefined {
  return typeof score === 'number' && !Number.isNaN(score) ? score : undefined;
}

/** `postedDate` as epoch millis, or `undefined` when missing or invalid. */
function postedTime(job: JobListing): number | undefined {
  const time = new Date(job.postedDate).getTime();
  return Number.isNaN(time) ? undefined : time;
}

/** Descending comparator that always puts `undefined` last. */
function compareDescending(
  a: number | undefined,
  b: number | undefined,
): number {
  if (a === undefined || b === undefined) {
    return a === b ? 0 : a === undefined ? 1 : -1;
  }
  return b - a;
}
