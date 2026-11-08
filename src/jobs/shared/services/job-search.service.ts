import { Injectable } from '@nestjs/common';
import type { JobPosting } from '@prisma/client';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  PROVIDER_SEARCH_FILTERS,
  ProviderListingTerms,
  ProviderPage,
  ProviderSearchFilter,
  SearchClient,
  SearchPlanContext,
  providerTraits,
} from '../../interfaces/job-provider.interface';
import {
  JobListing,
  JobSearchFilters,
  RemoteScope,
  SearchQuery,
} from '../../types/job.types';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  FetchPostingsOptions,
  FetchPostingsResult,
  JobPage,
  JobSearchOptions,
  JobSearchPostFilters,
  JobSearchProviderFailure,
  JobSearchResponse,
  JobSort,
  MAX_PAGE_SIZE,
  ProviderFailureReason,
} from '../../types/job-search.types';
import { BOARD_SITES } from '../boards/board-sites';
import { isCountryCode } from '../countries/countries.util';
import { isOpenToCountry } from '../countries/eligibility.util';
import {
  JobProviderError,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../errors/job-errors';
import { JobPostingsService } from '../postings/job-postings.service';
import {
  MANUAL_POSTING_SOURCE,
  maxPostingAgeDays,
} from '../postings/posting.constants';
import {
  type DedupRow,
  dedupListing,
  mergedCopies,
  normalizeSource,
  postingKey,
  postingToListing,
} from '../postings/posting.mapper';
import {
  ProviderQueryLogService,
  QueryFilterKey,
  PARTIAL_FILTER_KEY_SUFFIX,
} from '../postings/provider-query-log.service';
import { DeduplicationService } from '../providers/deduplication.service';
import { searchWordSet, sharesSearchWord } from '../providers/feed-search.util';
import { ProviderRegistry } from '../providers/provider-registry';

/**
 * Per-user, per-provider budget: by default at most this many requests to
 * each provider per user in one {@link PROVIDER_BUDGET_WINDOW_MS} window
 * (query-log misses of the user's search runs). Query-log hits and searches
 * a provider would answer without a request never count. Override with
 * `JOBS_PROVIDER_BUDGET_MAX_CALLS`.
 */
export const PROVIDER_BUDGET_MAX_CALLS = 60;
export const PROVIDER_BUDGET_WINDOW_MS = 10 * 60 * 1000;

/**
 * Default most pages one search reads from a paging provider
 * (`JOBS_MAX_PAGES_PER_QUERY`); a provider's own `paging.maxPages` may be
 * lower.
 */
export const DEFAULT_MAX_PAGES_PER_QUERY = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Most users whose budget is tracked at once. Past it the least recently
 * active user is forgotten (their budget starts over), so memory stays
 * bounded.
 */
export const PROVIDER_BUDGET_MAX_USERS = 10_000;

/**
 * How long the public board's search reuses a finished call that was not
 * logged (a failure, or an answer the provider marked incomplete), so
 * polls in that window do not call the site again.
 */
export const GATHER_UNLOGGED_REUSE_MS = 90_000;

/**
 * Most finished unlogged calls the public board's search keeps for reuse
 * ({@link GATHER_UNLOGGED_REUSE_MS}). Past it the oldest is dropped, and
 * the next request for it calls the site again: it bounds memory only.
 */
export const GATHER_UNLOGGED_MAX_KEPT = 2_000;

/**
 * How often, at most, a run's partial results
 * ({@link FetchPostingsOptions.onPartial}) are delivered: the first at once,
 * each next one this long after the start of the previous one.
 */
export const PARTIAL_RESULTS_INTERVAL_MS = 2_000;

/** Kept calls past their reuse window are swept at most this often. */
const FLIGHT_SWEEP_INTERVAL_MS = 1_000;

/** Options of {@link JobSearchService.gather}. */
export interface GatherOptions {
  /** How long to wait for the tasks before answering. */
  waitMs: number;
  /** The end user, when the request speaks for one. */
  client?: SearchClient;
  /** Most posting ids returned. */
  maxIds: number;
}

/** The answer of {@link JobSearchService.gather}. */
export interface GatherResult {
  /** Posting ids in gather order, deduplicated. */
  ids: string[];
  /**
   * Ids of the other stored postings merged into one of `ids` (the same
   * job from another site), by its id; ids without merged copies are
   * absent.
   */
  copies: Record<string, string[]>;
  pending: boolean;
  degraded: boolean;
  unavailable: boolean;
}

/** Provider requests one user has made in their current budget window. */
interface ProviderBudget {
  windowStart: number;
  used: number;
}

/** The filters a provider call carries: `remote: true` and the country. */
type ProviderFilters = Pick<JobSearchFilters, 'remote' | 'country'>;

/**
 * The provider-side filters of a search that a provider honours:
 * `remote: true` and a valid ISO `country`, each only when `supported`
 * lists it.
 */
function supportedFilters(
  filters: ProviderFilters | null | undefined,
  supported: readonly ProviderSearchFilter[],
): ProviderFilters {
  const kept: ProviderFilters = {};
  if (supported.includes('remote') && filters?.remote === true) {
    kept.remote = true;
  }
  if (supported.includes('country') && isCountryCode(filters?.country)) {
    kept.country = filters.country;
  }
  return kept;
}

/** One distinct search: the query text and the query-log keys it maps to. */
interface FetchQuery {
  /** Trimmed query text sent to the provider. */
  text: string;
  /** Sent to the provider; empty when the search has none. */
  filters: ProviderFilters;
  filterKey: QueryFilterKey;
}

/** A single unit of fan-out work: one query against one provider. */
interface FanOutTask {
  provider: JobProvider;
  query: FetchQuery;
  /**
   * The provider needs the end user and the request has none: the task
   * only reads its query log, and on a miss is skipped, with no provider
   * call and no log write.
   */
  logOnly?: boolean;
}

/** One fetched page of a task, as stored. */
interface FetchedPage {
  rows: JobPosting[];
  /** Whether the provider has results after this page. */
  hasMore: boolean;
  /**
   * Whether a further page may be asked for, as far as age goes: for a
   * provider whose pages cost a request, whether the page held a posting
   * within the max posting age (`JOBS_MAX_POSTING_AGE_DAYS`), by its raw
   * `newestPostedAt` when the provider gives one, else by its listings
   * (an undated one counts as recent; an empty page counts, as its
   * postings were filtered by the provider). A page of stored postings
   * (`ProviderPage.postings`: a warm board site answering from the
   * catalog) costs no quota and is always current, so a search pages
   * through old board jobs too. Every listing is kept whatever its age;
   * this only keeps paid paging off old listings.
   */
  current: boolean;
  /** Ids of the listings the provider returned, before any filtering. */
  listingIds: string[];
  /**
   * Whether the provider said the page is not its whole answer
   * (`ProviderPage.incomplete`): the rows are kept, the task not logged.
   */
  incomplete: boolean;
}

/** A task's fetch so far: its pages and when it must be done. */
interface TaskFetch {
  task: FanOutTask;
  /** Epoch ms by which every page of the task must have answered. */
  deadline: number;
  pages: FetchedPage[];
  /**
   * The query-log filter key the fetch is logged under: the task's own,
   * or its partial key ({@link PARTIAL_FILTER_KEY_SUFFIX}) when it reads
   * page 1 only of a provider that pages for a run, or when a run's paging
   * stopped before its natural end ({@link JobSearchService.fetchMorePages}).
   */
  logKey: QueryFilterKey;
  /**
   * Set when a later page found the provider's allowance used up: the
   * pages fetched are kept but not logged, so the first search after the
   * allowance refills fetches the task again.
   */
  allowanceUsedUp?: boolean;
}

/**
 * A task's postings: fetched from the provider, log-hit ids to load, or
 * none (a `logOnly` task its log did not answer).
 */
type TaskOutcome =
  { fetched: TaskFetch } | { cachedIds: string[] } | { skipped: true };

/** How one request fetches the first page of its tasks. */
interface FirstPageCall {
  /** Bypass the query log. */
  refresh?: boolean;
  /** The instant the query log's freshness is measured from. */
  now: Date;
  /** Per-call timeout. */
  timeoutMs: number;
  /** The end user, when the request has one. */
  client?: SearchClient;
  /** The user whose run reads further pages; none on the public board. */
  pagingUser?: string;
  /** Called once for each provider request made. */
  onCall(): void;
}

/** How {@link JobSearchService.entriesOf} reads and lists rows. */
interface EntryRows<T extends DedupRow> {
  /** The rows of log-hit ids, in any order; unknown ids left out. */
  load(ids: string[]): Promise<T[]>;
  /** A fetched row as a row of the caller's shape. */
  fromFetched(row: JobPosting): T;
  /** The listing deduplicated and handed back. */
  toListing(row: T): JobListing;
}

/** A first-page call in the public board's single flight. */
interface Flight {
  outcome: Promise<TaskOutcome>;
  /** Epoch ms it finished unlogged; unset while running. */
  settledAt?: number;
}

/**
 * A deduplicated posting and its listing (with merged source tags), plus
 * the ids of the other stored postings merged into it.
 */
interface FetchedEntry<T extends DedupRow = JobPosting> {
  posting: T;
  listing: JobListing;
  copies: string[];
}

/**
 * The provider filters of each search of one query (contract L2): one per
 * Location with `country` set to it, or one without a country when there is
 * no Location (the public board). `remote: true` is carried along; every
 * other filter is applied to the stored postings instead. Invalid codes are
 * skipped.
 */
export function locationFilters(
  filters: { remote?: boolean } | null | undefined,
  locations: readonly string[] = [],
): ProviderFilters[] {
  const remote: ProviderFilters =
    filters?.remote === true ? { remote: true } : {};
  const countries = [...new Set(locations)].filter(isCountryCode);
  return countries.length > 0
    ? countries.map((country) => ({ ...remote, country }))
    : [remote];
}

/**
 * The searches of a dashboard search run: every query once per Location
 * ({@link locationFilters}), so a run makes providers x queries x locations
 * provider calls at most.
 */
export function searchesPerLocation(
  queries: string[],
  filters: { remote?: boolean } | null | undefined,
  locations: readonly string[] = [],
): SearchQuery[] {
  const perQuery = locationFilters(filters, locations);
  return queries.flatMap((query) =>
    perQuery.map((providerFilters) =>
      Object.keys(providerFilters).length > 0
        ? { query, filters: providerFilters }
        : { query },
    ),
  );
}

/**
 * Job search orchestrator over the shared posting store.
 *
 * {@link fetchPostings} fans every query out to every registered
 * {@link JobProvider}, once per country when the queries carry one (see
 * {@link searchesPerLocation}):
 *
 * 1. **Query log**: a (provider, query, country and remote filter) fetched
 *    within the provider's TTL (`queryLogTtlMs`, else the log TTL) reuses
 *    the posting ids stored in `provider_query_fetches` (unless `refresh`,
 *    which a `metered` provider ignores), across instances and restarts.
 *    Only the filters a provider honours (`supportedSearchFilters`) reach
 *    it and its keys, so searches that differ in a filter it ignores are
 *    one task for it.
 * 2. **Fetch**: the misses call the provider concurrently, each guarded by a
 *    timeout. Results are upserted into `job_postings` (bumping
 *    `last_seen_at`) and logged. A provider that throws or hangs is reported
 *    in `failures` and not logged, so the next search retries it. A task
 *    whose provider's allowance is used up (`quota_exhausted`) is skipped
 *    quietly: neither failed nor succeeded, and not logged either. A task
 *    with a page its provider marked `incomplete` keeps its postings but
 *    is not logged, on the first page or a later one.
 * 3. **Deduplication**: cross-provider duplicates are merged by
 *    {@link DeduplicationService} and mapped back to the surviving rows.
 *
 * {@link search} (public board) searches only the providers whose
 * `publicBoard` is not false, and adds the remote, source and salary
 * post-filters, sorting and pagination in memory. {@link gather} (the
 * public job board's visitor searches) asks the same providers within a
 * time budget, answers with what settled, and lets slow calls finish in
 * the background. {@link getJob} reads the stored posting first and calls
 * the provider only for an unknown one.
 */
@Injectable()
export class JobSearchService {
  /**
   * Provider budgets by user id (least recently active first), each by
   * provider source.
   */
  private readonly providerBudgets = new Map<
    string,
    Map<string, ProviderBudget>
  >();
  private lastBudgetSweep = 0;
  /** Requests per provider, user and window (`JOBS_PROVIDER_BUDGET_MAX_CALLS`). */
  private readonly budgetMaxCalls: number;
  /** Most pages per search (`JOBS_MAX_PAGES_PER_QUERY`). */
  private readonly maxPagesPerQuery: number;
  /**
   * Pages after the first are reserved only while a provider's used
   * budget stays within this (`JOBS_PAGING_BUDGET_MAX_CALLS`, default half
   * the budget), so paging never takes what the next runs' first pages
   * need.
   */
  private readonly pagingBudgetCalls: number;
  /**
   * A provider whose pages cost a request is asked for a further page
   * only after a page with a posting this recent
   * (`JOBS_MAX_POSTING_AGE_DAYS`, `FetchedPage.current`), so paging spends
   * no quota on old listings; it decides nothing about what is stored or
   * shown.
   */
  private readonly maxPostingAgeMs: number;
  /**
   * The public board's first-page calls, running or finished unlogged, by
   * source, query key and filter key ({@link gather}).
   */
  private readonly flights = new Map<string, Flight>();
  /**
   * The flights finished unlogged (kept for reuse), oldest first: expiry
   * and the bound drop them from the head.
   */
  private readonly keptFlights = new Map<string, Flight>();
  /** Most flights kept ({@link GATHER_UNLOGGED_MAX_KEPT}). */
  private readonly maxKeptFlights = GATHER_UNLOGGED_MAX_KEPT;
  private lastFlightSweep = 0;

  constructor(
    private readonly providerRegistry: ProviderRegistry,
    private readonly deduplicationService: DeduplicationService,
    private readonly postings: JobPostingsService,
    private readonly queryLog: ProviderQueryLogService,
    private readonly logger: LoggerService,
  ) {
    const configured = Number(process.env.JOBS_PROVIDER_BUDGET_MAX_CALLS);
    this.budgetMaxCalls =
      Number.isInteger(configured) && configured > 0
        ? configured
        : PROVIDER_BUDGET_MAX_CALLS;
    const share = Number(process.env.JOBS_PAGING_BUDGET_MAX_CALLS);
    this.pagingBudgetCalls = Math.min(
      this.budgetMaxCalls,
      process.env.JOBS_PAGING_BUDGET_MAX_CALLS?.trim() &&
        Number.isInteger(share) &&
        share >= 0
        ? share
        : Math.floor(this.budgetMaxCalls / 2),
    );
    const pages = Number(process.env.JOBS_MAX_PAGES_PER_QUERY);
    this.maxPagesPerQuery =
      Number.isInteger(pages) && pages > 0
        ? pages
        : DEFAULT_MAX_PAGES_PER_QUERY;
    this.maxPostingAgeMs = maxPostingAgeDays() * DAY_MS;
  }

  /**
   * Fetches postings for every query from every registered provider, through
   * the shared query log.
   *
   * Never throws for provider-level problems: a provider that fails, returns
   * garbage or hangs is dropped and reported in `failures`; one whose
   * allowance is used up is only skipped. With no provider registered the
   * result is empty with one `not_configured` failure.
   *
   * @param queries - Blank queries are dropped and repeats (same text up to
   *   case and whitespace, same supported country and remote filter)
   *   collapse into one task per provider. Only `filters.country` (an ISO
   *   code) and `filters.remote === true` reach a provider, each only when
   *   the provider supports it.
   * @param options - Query-log bypass, per-call timeout, and the partial
   *   results callback ({@link FetchPostingsOptions.onPartial}).
   */
  async fetchPostings(
    queries: SearchQuery[],
    options: FetchPostingsOptions = {},
  ): Promise<FetchPostingsResult> {
    const { entries, providerCalls, failures, succeededTasks } =
      await this.fetchEntries(queries, options);
    return {
      ...postingsAndCopies(entries),
      providerCalls,
      failures,
      succeededTasks,
    };
  }

  /**
   * Public board search: {@link fetchPostings} over the public board
   * providers ({@link getPublicBoardSources}), then the post-filters,
   * sorting and one page, in memory. `degraded` leaves `not_configured`
   * failures out; `unavailable` is set when something failed and no
   * provider/query pair succeeded.
   */
  async search(
    queries: SearchQuery[],
    options?: JobSearchOptions,
  ): Promise<JobSearchResponse> {
    const { entries, failures, succeededTasks } = await this.fetchEntries(
      queries,
      {
        refresh: options?.refresh,
        providerTimeoutMs: options?.providerTimeoutMs,
        client: options?.client,
      },
      this.publicBoardProviders(),
    );
    const listings = entries.map((entry) => entry.listing);

    const filtered = this.applyFilters(listings, options?.filters);
    const sorted = this.sortListings(filtered, options?.sort);

    if (listings.length > 0) {
      this.logger.log(
        `Job search: ${listings.length} unique -> ${filtered.length} after filters`,
      );
    }

    return {
      ...this.paginate(sorted, options?.offset, options?.limit),
      degraded: failures.some((failure) => failure.reason !== 'not_configured'),
      unavailable: failures.length > 0 && succeededTasks === 0,
      failures,
    };
  }

  /**
   * The public board's search (a visitor's words, once per Location
   * country): the public-board providers only
   * ({@link getPublicBoardSources}; a provider kept off the board is never
   * asked), page 1 of each task through the query log (a run's full entry
   * first, then the partial one, under which a provider that pages for
   * runs logs the board's page 1 and a run's pages up to an early stop:
   * see {@link firstPage}), answering when
   * every task has settled or after `waitMs`, whichever comes first.
   *
   * - A provider that needs the end user, asked without one, only reads
   *   its query log (`logOnly`): on a miss it is skipped, with no call and
   *   no log write. Its `canSearch` still decides the rest (a country it
   *   has a site for).
   * - Each task's outcome counts the moment it settles, so a site's quick
   *   log hit is in the first answer while its slow task runs.
   * - Single flight per instance, by source, query key and filter key: a
   *   request joins a running call instead of starting another; a
   *   finished call that was not logged (a failure, an incomplete answer)
   *   is reused for {@link GATHER_UNLOGGED_REUSE_MS}, at most
   *   {@link GATHER_UNLOGGED_MAX_KEPT} of them (the oldest dropped first).
   * - A task still running when the answer leaves keeps going, within the
   *   per-call timeout, and writes as any search does; its failure is
   *   logged, never thrown.
   * - Log hits read only the columns deduplication and the Location check
   *   need.
   *
   * @returns The posting ids in gather order (the tasks round robin,
   *   deduplicated), at most `maxIds`, with the copies merged into each;
   *   `pending` while a task runs;
   *   `degraded` once nothing is pending and a task failed (not counting
   *   `not_configured`); `unavailable` once nothing is pending, a task
   *   failed and none succeeded (a skipped task is neither), or when no
   *   public-board provider is registered
   */
  async gather(
    queries: SearchQuery[],
    options: GatherOptions,
  ): Promise<GatherResult> {
    const providers = this.publicBoardProviders();
    if (providers.length === 0) {
      this.logger.error('Board search called with no public board provider');
      return {
        ids: [],
        copies: {},
        pending: false,
        degraded: false,
        unavailable: true,
      };
    }
    const hasClient = !!options.client;
    const tasks = this.plannedTasks(queries, providers, {
      hasClient: true,
    }).map((task) =>
      !hasClient && providerTraits(task.provider).requiresClient
        ? { ...task, logOnly: true }
        : task,
    );
    const call: FirstPageCall = {
      now: new Date(),
      timeoutMs: DEFAULT_PROVIDER_TIMEOUT_MS,
      client: options.client,
      onCall: () => undefined,
    };

    const settled = new Array<PromiseSettledResult<TaskOutcome> | undefined>(
      tasks.length,
    );
    const running = tasks.map((task, index) =>
      this.sharedFirstPage(task, call).then(
        (value) => {
          settled[index] = { status: 'fulfilled', value };
        },
        (reason: unknown) => {
          settled[index] = { status: 'rejected', reason };
        },
      ),
    );
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(running),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, options.waitMs);
      }),
    ]);
    clearTimeout(timer);

    // What settled by now: a task settling later counts in the next request.
    const answered = [...settled];
    const pending = answered.some((outcome) => outcome === undefined);
    const { entries, failures, skippedTasks } = await this.entriesOf(
      tasks,
      answered,
      {
        load: (ids) => this.postings.findDedupRows(ids),
        fromFetched: (row): DedupRow => row,
        toListing: dedupListing,
      },
    );
    const finished = answered.filter((outcome) => outcome !== undefined);
    const succeeded = finished.length - failures.length - skippedTasks;
    const kept = entries.slice(0, Math.max(0, options.maxIds));
    const copies: Record<string, string[]> = {};
    for (const entry of kept) {
      if (entry.copies.length > 0) {
        copies[entry.posting.id] = entry.copies;
      }
    }
    return {
      ids: kept.map((entry) => entry.posting.id),
      copies,
      pending,
      degraded:
        !pending &&
        failures.some((failure) => failure.reason !== 'not_configured'),
      unavailable: !pending && failures.length > 0 && succeeded === 0,
    };
  }

  /**
   * {@link firstPage} through the single-flight map of the public board:
   * a request joins the running call of the same source, query and
   * filters, or reuses one that finished unlogged less than
   * {@link GATHER_UNLOGGED_REUSE_MS} ago. A `logOnly` task joins a running
   * call but never starts one, so a request with the end user never waits
   * on a log read that cannot call. Every flight's outcome is handled
   * here, so a call that fails after its request answered is logged and
   * nothing is left unhandled; a call its request queue refused (never
   * sent) is logged at debug only.
   */
  private sharedFirstPage(
    task: FanOutTask,
    call: FirstPageCall,
  ): Promise<TaskOutcome> {
    const now = Date.now();
    this.sweepKeptFlights(now);
    const key = [
      normalizeSource(task.provider.source),
      this.queryLog.queryKey(task.query.text),
      task.query.filterKey,
    ].join('|');
    const current = this.flights.get(key);
    if (
      current &&
      (current.settledAt === undefined ||
        now - current.settledAt < GATHER_UNLOGGED_REUSE_MS)
    ) {
      return current.outcome;
    }
    if (task.logOnly) {
      return this.firstPage(task, call);
    }

    if (current) {
      this.dropKeptFlight(key, current);
    }
    const flight: Flight = { outcome: this.firstPage(task, call) };
    this.flights.set(key, flight);
    flight.outcome.then(
      (outcome) => {
        const unlogged =
          'fetched' in outcome &&
          outcome.fetched.pages.some((page) => page.incomplete);
        if (unlogged) {
          this.keepFlight(key, flight);
        } else if (this.flights.get(key) === flight) {
          this.flights.delete(key);
        }
      },
      (error: unknown) => {
        this.keepFlight(key, flight);
        const source = task.provider.source;
        if (error instanceof JobProviderError && error.notSent) {
          this.logger.debug(
            `Board search: ${source} "${task.query.text}" not sent: ${this.describeError(error)}`,
          );
        } else {
          this.logger.warn(
            `Board search: ${source} "${task.query.text}" failed: ${this.describeError(error)}`,
          );
        }
      },
    );
    return flight.outcome;
  }

  /**
   * Keeps a flight that finished unlogged for reuse, newest last, dropping
   * the oldest kept past {@link GATHER_UNLOGGED_MAX_KEPT}.
   */
  private keepFlight(key: string, flight: Flight): void {
    flight.settledAt = Date.now();
    if (this.flights.get(key) !== flight) {
      return;
    }
    this.keptFlights.delete(key);
    this.keptFlights.set(key, flight);
    for (const [oldKey, old] of this.keptFlights) {
      if (this.keptFlights.size <= this.maxKeptFlights) {
        break;
      }
      this.dropKeptFlight(oldKey, old);
    }
  }

  /**
   * Drops the kept flights past {@link GATHER_UNLOGGED_REUSE_MS}, oldest
   * first, stopping at the first still in its window, so it touches only
   * the expired. Runs at most once per {@link FLIGHT_SWEEP_INTERVAL_MS};
   * a lookup in between still refuses an expired flight.
   */
  private sweepKeptFlights(now: number): void {
    if (now - this.lastFlightSweep < FLIGHT_SWEEP_INTERVAL_MS) {
      return;
    }
    this.lastFlightSweep = now;
    for (const [key, flight] of this.keptFlights) {
      if (now - (flight.settledAt ?? now) < GATHER_UNLOGGED_REUSE_MS) {
        break;
      }
      this.dropKeptFlight(key, flight);
    }
  }

  private dropKeptFlight(key: string, flight: Flight): void {
    this.keptFlights.delete(key);
    if (this.flights.get(key) === flight) {
      this.flights.delete(key);
    }
  }

  /**
   * Applies post-search filters to listings.
   *
   * @param listings - Listings to narrow.
   * @param filters - Remote, source and salary filters; all optional.
   */
  applyFilters(
    listings: JobListing[],
    filters?: JobSearchPostFilters,
  ): JobListing[] {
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

    return result;
  }

  /**
   * Orders listings.
   *
   * - `relevance` (default): returns the input unchanged (provider order).
   * - `date`: newest `postedDate` first; listings without a valid date last.
   *
   * Sorting is stable, so ties keep provider order. The input array is never
   * mutated.
   */
  sortListings(
    listings: JobListing[],
    sort: JobSort = 'relevance',
  ): JobListing[] {
    if (sort === 'date') {
      return [...listings].sort((a, b) =>
        compareDescending(postedTime(a), postedTime(b)),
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
   * Looks one job up by its source and external id: the stored posting
   * first (no provider call, whether or not its provider is registered, so
   * the pages of postings from a retired or disabled provider keep
   * working), then the registered provider's `getJob`, whose result is
   * upserted. A board site's posting still waiting for its text
   * (`description_complete` false: the board index stores every job it
   * lists, and fetches texts later) counts as not stored.
   *
   * @returns The listing, or `null` when the provider does not know the id
   * @throws UnknownJobSourceError when nothing is stored for the id and no
   *   provider is registered for `source`
   * @throws JobProviderError when the provider call fails or times out
   */
  async getJob(
    source: string,
    id: string,
    options: { providerTimeoutMs?: number } = {},
  ): Promise<JobListing | null> {
    // A pasted posting is private to its user: never served here.
    if (normalizeSource(source) === MANUAL_POSTING_SOURCE) {
      return null;
    }
    const known = await this.postings.findBySourceExternalId(source, id);
    if (known && (known.description_complete || !isBoardSite(known.source))) {
      return postingToListing(known);
    }

    const provider = this.providerRegistry.get(source);
    if (!provider) {
      throw new UnknownJobSourceError(source);
    }

    let job: JobListing | null;
    try {
      job = await this.withTimeout(
        provider.source,
        (signal, deadline) => provider.getJob(id, { signal, deadline }),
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

    const [row] = await this.postings.upsertListings([job]);
    return row ? postingToListing(row) : job;
  }

  /**
   * How many provider requests a search of `queries` would make now: the
   * (registered provider, query, Location) triples with no fresh query-log
   * entry (each provider by its own TTL), or every triple when `refresh` is
   * set (D16), but a `metered` provider's, which `refresh` does not bypass.
   * Without locations each query counts once, as in
   * {@link locationFilters}.
   *
   * Each miss counts its first page only: the pages after it (providers
   * with `paging`) depend on what the first returns, so they are not
   * pre-counted; a run reserves them from the user's budget as it fetches
   * them, only within the paging share of the budget
   * (`JOBS_PAGING_BUDGET_MAX_CALLS`), and stops paging past it. The count
   * is a run's: an entry holding a partial answer (its partial key,
   * {@link PARTIAL_FILTER_KEY_SUFFIX}: the public board's page 1, or a
   * run's pages up to an early stop) is a miss, as a run fetches the task
   * again to page it. A run whose paging share is spent, and a `metered`
   * provider's task, take that entry instead (see `pagingShareSpent` and
   * `firstPage`), so for them the count may be high.
   *
   * Accepted risk (security review L2): the query log is shared across
   * users, so a count below the number of triples tells the caller that
   * someone, possibly another user, searched the same query and filters
   * within the log TTL. The log holds no user ids, so nothing says who, and
   * the signal is of low value.
   *
   * @param queries - Query texts; blanks and case/whitespace repeats collapse
   *   exactly as in {@link fetchPostings}.
   * @param filters - Only `remote === true` is part of the log key.
   * @param locations - ISO codes; each is part of the log key.
   */
  async countProviderMisses(
    queries: string[],
    filters?: { remote?: boolean } | null,
    refresh = false,
    locations: readonly string[] = [],
    context: SearchPlanContext = { hasClient: false },
  ): Promise<number> {
    const bySource = await this.countProviderMissesBySource(
      queries,
      filters,
      refresh,
      locations,
      context,
    );
    return Object.values(bySource).reduce((total, count) => total + count, 0);
  }

  /**
   * {@link countProviderMisses} by provider source (lowercase): only the
   * searches a provider would make a request for count (see
   * `JobProvider.canSearch` and `requiresClient`).
   *
   * @param context - Whether the search will have an end user: a run
   *   started by a request has one, and so does the estimate shown with the
   *   draft (runs start from the app).
   */
  async countProviderMissesBySource(
    queries: string[],
    filters?: { remote?: boolean } | null,
    refresh = false,
    locations: readonly string[] = [],
    context: SearchPlanContext = { hasClient: false },
  ): Promise<Record<string, number>> {
    const tasks = this.plannedTasks(
      searchesPerLocation(queries, filters, locations),
      this.providerRegistry.getAll(),
      context,
    );
    const groups = new Map<
      string,
      { provider: JobProvider; filterKey: QueryFilterKey; queries: string[] }
    >();
    for (const { provider, query } of tasks) {
      const key = `${normalizeSource(provider.source)} ${query.filterKey}`;
      const group = groups.get(key) ?? {
        provider,
        filterKey: query.filterKey,
        queries: [],
      };
      group.queries.push(query.text);
      groups.set(key, group);
    }

    const counts: Record<string, number> = {};
    for (const provider of this.providerRegistry.getAll()) {
      counts[normalizeSource(provider.source)] = 0;
    }
    await Promise.all(
      [...groups.values()].map(async ({ provider, filterKey, queries }) => {
        const misses = await this.queryLog.countMisses(
          queries,
          [{ source: provider.source, ttlMs: this.queryLogTtlOf(provider) }],
          [filterKey],
          refresh && !providerTraits(provider).metered,
        );
        // Read after the await: the groups of one provider run concurrently.
        counts[normalizeSource(provider.source)] += misses;
      }),
    );
    return counts;
  }

  /** Source ids of the registered providers, in registration order. */
  getRegisteredSources(): string[] {
    return this.providerRegistry.getSources();
  }

  /**
   * Source ids of the registered providers the public board searches (their
   * `publicBoard` is not false), in registration order.
   */
  getPublicBoardSources(): string[] {
    return this.publicBoardProviders().map((provider) =>
      normalizeSource(provider.source),
    );
  }

  /**
   * How postings of `source` may be shown and passed on (attribution,
   * syndication); the defaults (no attribution, no syndication) for a
   * source no provider describes.
   */
  getListingTerms(source: string): ProviderListingTerms {
    return this.providerRegistry.getListingTerms(source);
  }

  /**
   * Counts provider requests (by provider source) against the user's
   * budget of each provider, or throws {@link ProviderBudgetExceededError}
   * (counting nothing) when any provider's would be exceeded; its
   * `retryAfterSeconds` is when every exceeded window has reset. Anonymous
   * calls (no `userId`) are not budgeted here; the public endpoints are
   * rate limited per client instead.
   */
  reserveProviderCalls(
    userId: string | undefined,
    callsBySource: Record<string, number>,
  ): void {
    const requested = Object.entries(callsBySource).filter(
      ([, calls]) => calls > 0,
    );
    if (!userId || requested.length === 0) {
      return;
    }

    const now = Date.now();
    this.sweepProviderBudgets(now);

    const budgets =
      this.providerBudgets.get(userId) ?? new Map<string, ProviderBudget>();
    const next = new Map<string, ProviderBudget>();
    let retryAfterMs = 0;
    for (const [source, calls] of requested) {
      const current = budgets.get(source);
      const budget =
        current && now - current.windowStart < PROVIDER_BUDGET_WINDOW_MS
          ? current
          : { windowStart: now, used: 0 };
      if (budget.used + calls > this.budgetMaxCalls) {
        retryAfterMs = Math.max(
          retryAfterMs,
          budget.windowStart + PROVIDER_BUDGET_WINDOW_MS - now,
        );
        this.logger.warn(
          `Provider budget exceeded for user ${userId}: ${source} ${budget.used} of ${this.budgetMaxCalls} calls used, ${calls} more requested`,
        );
      }
      next.set(source, {
        windowStart: budget.windowStart,
        used: budget.used + calls,
      });
    }
    if (retryAfterMs > 0) {
      throw new ProviderBudgetExceededError(Math.ceil(retryAfterMs / 1000));
    }

    for (const [source, budget] of next) {
      budgets.set(source, budget);
    }
    // Re-insert so the map stays ordered by last activity.
    this.providerBudgets.delete(userId);
    this.providerBudgets.set(userId, budgets);
  }

  /** The registered providers whose `publicBoard` is not false. */
  private publicBoardProviders(): JobProvider[] {
    return this.providerRegistry
      .getAll()
      .filter((provider) => providerTraits(provider).publicBoard);
  }

  /**
   * Fan-out over `providers` (default: every registered one; without
   * `options.client`, those that require one are left out) through the
   * query log, then deduplication. Each surviving posting comes with its
   * listing, which carries the merged `sourceTags`. `succeededTasks` counts
   * the tasks that did not fail (query-log hits and provider answers); a
   * task skipped because its provider's allowance is used up counts as
   * neither.
   */
  private async fetchEntries(
    queries: SearchQuery[],
    options: FetchPostingsOptions,
    candidates: JobProvider[] = this.providerRegistry.getAll(),
  ): Promise<{
    entries: FetchedEntry[];
    providerCalls: number;
    failures: JobSearchProviderFailure[];
    succeededTasks: number;
  }> {
    const searches = this.fetchQueries(queries, PROVIDER_SEARCH_FILTERS);

    if (searches.length === 0) {
      this.logger.warn('Job search called with no usable queries');
      return { entries: [], providerCalls: 0, failures: [], succeededTasks: 0 };
    }

    const providers = options.client
      ? candidates
      : candidates.filter(
          (provider) => !providerTraits(provider).requiresClient,
        );
    if (providers.length === 0) {
      this.logger.error('Job search called with no registered providers');
      // Reported as a failure, not as a healthy empty result: "the app is
      // misconfigured" and "nothing matched your search" must not look alike
      // to the caller.
      return {
        entries: [],
        providerCalls: 0,
        failures: [{ provider: 'none', query: '', reason: 'not_configured' }],
        succeededTasks: 0,
      };
    }

    const tasks = this.plannedTasks(queries, providers, {
      hasClient: !!options.client,
    });

    this.logger.log(
      `Job search fan-out: ${searches.length} searches (queries × locations) over ${providers.length} providers = ${tasks.length} tasks${options.refresh ? ' (query log bypassed)' : ''}`,
    );

    // Only a user's search run pages, on that user's budget; the public
    // board reads one page per search.
    const pagingUser = options.budgetUserId;
    let providerCalls = 0;
    const call: FirstPageCall = {
      refresh: options.refresh,
      now: new Date(),
      timeoutMs: options.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      client: options.client,
      pagingUser,
      onCall: () => {
        providerCalls += 1;
      },
    };

    // Per provider: page 1 of all its tasks first, then its further pages,
    // each task logged as soon as its own paging ends. A slow provider
    // holds back no other provider's paging. A task's outcome is in
    // `settled` as soon as its page 1 settles, so a partial result sees it.
    const settled: PromiseSettledResult<TaskOutcome>[] = new Array<
      PromiseSettledResult<TaskOutcome>
    >(tasks.length);
    // The query-log rows are read once per search: a partial result does not
    // read again the postings an earlier one (or the final result) loaded.
    const loaded = new Map<string, JobPosting>();
    const rows: EntryRows<JobPosting> = {
      load: async (ids) => {
        const unique = [...new Set(ids)];
        const missing = unique.filter((id) => !loaded.has(id));
        if (missing.length > 0) {
          for (const row of await this.postings.findByIds(missing)) {
            loaded.set(row.id, row);
          }
        }
        return unique.flatMap((id) => {
          const row = loaded.get(id);
          return row ? [row] : [];
        });
      },
      fromFetched: (row) => row,
      toListing: postingToListing,
    };
    const { onPartial } = options;
    const partials = onPartial
      ? coalescedDelivery(async () => {
          try {
            const { entries } = await this.entriesOf(
              tasks,
              [...settled],
              rows,
              { quiet: true },
            );
            await onPartial(postingsAndCopies(entries));
          } catch (error) {
            this.logger.warn(
              `Job search partial result failed: ${this.describeError(error)}`,
            );
          }
        })
      : undefined;
    const taskIndexesBySource = new Map<string, number[]>();
    tasks.forEach((task, index) => {
      const source = normalizeSource(task.provider.source);
      taskIndexesBySource.set(source, [
        ...(taskIndexesBySource.get(source) ?? []),
        index,
      ]);
    });
    try {
      await Promise.all(
        [...taskIndexesBySource.values()].map(async (indexes) => {
          const outcomes = await Promise.all(
            indexes.map(async (index) => {
              const [outcome] = await Promise.allSettled([
                this.firstPage(tasks[index], call),
              ]);
              settled[index] = outcome;
              partials?.notify();
              return outcome;
            }),
          );
          await Promise.all(
            outcomes.map(async (outcome) => {
              if (
                pagingUser === undefined ||
                outcome.status !== 'fulfilled' ||
                !('fetched' in outcome.value) ||
                !this.pagesFurther(outcome.value.fetched.task, pagingUser)
              ) {
                return;
              }
              const { fetched } = outcome.value;
              // Read after the await: the tasks page concurrently.
              const pages = await this.fetchMorePages(
                fetched,
                pagingUser,
                options.client,
              );
              providerCalls += pages;
              await this.logFetch(fetched);
              partials?.notify();
            }),
          );
        }),
      );
    } finally {
      // No partial is delivered after, or races, the final result.
      await partials?.close();
    }

    const { entries, raw, failures, skippedTasks } = await this.entriesOf(
      tasks,
      settled,
      rows,
    );

    this.logger.log(
      `Job search results: ${raw} raw -> ${entries.length} unique (${providerCalls} provider calls, ${failures.length} failures)`,
    );

    return {
      entries,
      providerCalls,
      failures,
      succeededTasks: tasks.length - failures.length - skippedTasks,
    };
  }

  /**
   * The first page of a task: its fresh query-log entry (unless
   * `refresh`, which a `metered` provider's task ignores), else the
   * provider's page 1 ({@link fetchPage}), logged unless the task pages
   * further. A `logOnly` task the log does not answer is skipped, with no
   * provider call and no log write: an empty answer logged for it would
   * hide the provider from every later search.
   *
   * A task that reads page 1 only of a provider that pages for a run
   * ({@link readsFirstPageOnly}: the public board) logs it under its
   * partial key ({@link PARTIAL_FILTER_KEY_SUFFIX}), and reads the full
   * entry first, then that one. So does the read of a run's task whose
   * paging share is spent ({@link pagingShareSpent}): the run stops at page
   * 1 anyway, so a partial entry is as much as it would fetch. So does the
   * read of a `metered` provider's task: a search a run's deadline cut
   * short is not bought again within the provider's TTL. Every other
   * task reads the full key only. A run's task logs under the full key
   * unless its paging stops early ({@link fetchMorePages}), so a run that
   * can page never takes a board's single page, or a short fetch of
   * another run, for its whole answer.
   */
  private async firstPage(
    task: FanOutTask,
    call: FirstPageCall,
  ): Promise<TaskOutcome> {
    const { filterKey } = task.query;
    const partialKey = `${filterKey}${PARTIAL_FILTER_KEY_SUFFIX}`;
    const firstPageOnly = this.readsFirstPageOnly(task, call.pagingUser);
    const { metered } = providerTraits(task.provider);
    const readKeys =
      firstPageOnly || metered || this.pagingShareSpent(task, call.pagingUser)
        ? [filterKey, partialKey]
        : [filterKey];
    if (call.refresh !== true || metered) {
      for (const key of readKeys) {
        const fresh = await this.queryLog.getFresh(
          task.provider.source,
          task.query.text,
          key,
          call.now,
          this.queryLogTtlOf(task.provider),
        );
        if (fresh) {
          return { cachedIds: fresh.posting_ids };
        }
      }
    }
    if (task.logOnly) {
      return { skipped: true };
    }
    call.onCall();
    const deadline = Date.now() + call.timeoutMs;
    const first = await this.fetchPage(task, 1, deadline, call.client);
    const fetched: TaskFetch = {
      task,
      deadline,
      pages: [first],
      logKey: firstPageOnly ? partialKey : filterKey,
    };
    if (!this.pagesFurther(task, call.pagingUser)) {
      await this.logFetch(fetched);
    }
    return { fetched };
  }

  /**
   * The rows of the tasks' outcomes, cross-provider duplicates merged by
   * {@link DeduplicationService} in task order (provider registration
   * order, then query order, then the task's pages and rows in order) and
   * mapped back to the surviving rows, so of a job's copies the first
   * registered provider's survives: an employer's own posting before an
   * aggregator's, paid and excerpt-only sources last. One exception, the
   * dedup's rule 3: a remote copy of unknown reach gives way to a later copy
   * that states its reach, because the surviving stored row is what the
   * feed shows and filters on (who may apply). The survivors come
   * in round-robin order ({@link interleavePages}), each at the earliest
   * position of any of its copies ({@link earliestPosition}). A task with
   * no outcome (still running) adds nothing; a failed one is reported in
   * `failures`; one whose allowance is used up, or a `logOnly` task its
   * log did not answer, counts in `skippedTasks`. Log-hit rows are read
   * once for every task (`rows.load`), and a logged posting a task's
   * Location cannot apply to is left out. A job is left out when every
   * copy of it is a row of a provider whose search is loose
   * (`looseSearch`) with no word of the search, of any of the tasks'
   * queries, in its title ({@link sharesSearchWord} over
   * {@link searchWordSet}, so common words such as "de" or "remote" do
   * not count). A task whose own query has no word left (written in Greek
   * script, say) keeps its rows. The query log and the stored postings
   * keep every row, since other searches share them.
   *
   * @param options - `quiet`: log nothing about the tasks (a run's partial
   *   results read the same outcomes again and again; the final read logs
   *   each once)
   * @returns The entries, and how many rows there were before
   *   deduplication
   */
  private async entriesOf<T extends DedupRow>(
    tasks: readonly FanOutTask[],
    settled: ReadonlyArray<PromiseSettledResult<TaskOutcome> | undefined>,
    rows: EntryRows<T>,
    { quiet = false }: { quiet?: boolean } = {},
  ): Promise<{
    entries: FetchedEntry<T>[];
    raw: number;
    failures: JobSearchProviderFailure[];
    skippedTasks: number;
  }> {
    const log = quiet ? undefined : this.logger;
    const cachedIds = settled.flatMap((outcome) =>
      outcome?.status === 'fulfilled' && 'cachedIds' in outcome.value
        ? outcome.value.cachedIds
        : [],
    );
    const cachedRows = new Map(
      (await rows.load(cachedIds)).map((row) => [row.id, row]),
    );

    const pagesByTask: T[][][] = [];
    const failures: JobSearchProviderFailure[] = [];
    let skippedTasks = 0;
    const searchWords = searchWordSet(tasks.map((task) => task.query.text));
    // Rows of loose searches whose title has no word of the search, and
    // rows a loose search keeps whatever their title (its query has no word
    // the rule reads): see `unrelated` below.
    const unrelatedKeys = new Set<string>();
    const exemptKeys = new Set<string>();

    settled.forEach((outcome, index) => {
      if (outcome === undefined) {
        return;
      }
      const { provider, query } = tasks[index];
      const looseSearch = providerTraits(provider).looseSearch;
      const checked = looseSearch && searchWordSet([query.text]).size > 0;
      const marked = (taskRows: T[]): T[] => {
        if (!looseSearch) {
          return taskRows;
        }
        let left = 0;
        for (const row of taskRows) {
          const key = postingKey(row.source, row.external_id);
          if (!checked) {
            exemptKeys.add(key);
          } else if (!sharesSearchWord(row.title, searchWords)) {
            unrelatedKeys.add(key);
            left += 1;
          }
        }
        if (left > 0) {
          log?.debug(
            `${provider.source} "${query.text}": ${left} of ${taskRows.length} postings left out, the title has none of the search words`,
          );
        }
        return taskRows;
      };

      if (outcome.status === 'rejected' && isAllowanceUsedUp(outcome.reason)) {
        // The provider's allowance logs the pause; nothing reaches the
        // client, and the first search after the refill fetches it.
        skippedTasks += 1;
        log?.debug(
          `${provider.source} skipped "${query.text}": allowance used up`,
        );
        return;
      }

      if (outcome.status === 'rejected') {
        failures.push({
          provider: provider.source,
          query: query.text,
          reason: failureReason(outcome.reason),
        });
        if (
          outcome.reason instanceof JobProviderError &&
          outcome.reason.notSent
        ) {
          // Its request queue refused it: no request reached the provider.
          log?.debug(
            `Provider ${provider.source} did not send query "${query.text}": ${this.describeError(outcome.reason)}; continuing with degraded results`,
          );
        } else {
          log?.warn(
            `Provider ${provider.source} failed for query "${query.text}": ${this.describeError(outcome.reason)}; continuing with degraded results`,
          );
        }
        return;
      }

      if ('skipped' in outcome.value) {
        skippedTasks += 1;
        log?.debug(
          `${provider.source} skipped "${query.text}": no end user, and nothing in the query log`,
        );
        return;
      }

      if ('fetched' in outcome.value) {
        pagesByTask.push(
          outcome.value.fetched.pages.map((page) =>
            marked(page.rows.map((row) => rows.fromFetched(row))),
          ),
        );
        return;
      }
      log?.debug(
        `Query log hit: ${provider.source} "${query.text}" (${outcome.value.cachedIds.length} postings)`,
      );
      // Entries logged before the per-Location rule (or by another task
      // shape) may hold postings the Location cannot apply to.
      const country = query.filters.country;
      const logged = outcome.value.cachedIds
        .map((id) => cachedRows.get(id))
        .filter(
          (row): row is T =>
            !!row && (country === undefined || rowOpenToCountry(row, country)),
        );
      // A log entry keeps no page boundaries: cut it at the page size.
      pagesByTask.push(
        inPages(marked(logged), providerTraits(provider).paging?.pageSize),
      );
    });
    const found = interleavePages(pagesByTask);

    const rowByKey = new Map(
      found.map((row) => [postingKey(row.source, row.external_id), row]),
    );
    const positions = new Map<string, number>();
    found.forEach((row, index) => {
      const key = postingKey(row.source, row.external_id);
      if (!positions.has(key)) {
        positions.set(key, index);
      }
    });
    /**
     * Every copy of a deduplicated job is a loose search's row with no word
     * of the search in its title. A job with any other copy stays, with
     * all its copies, so the state of each copy still reaches the results
     * (a job hidden under one source's copy stays hidden under another).
     */
    const unrelated = (listing: JobListing): boolean =>
      [
        postingKey(listing.source, listing.id),
        ...Object.entries(listing.sourceIds ?? {}).map(([source, id]) =>
          postingKey(source, id),
        ),
      ].every((key) => unrelatedKeys.has(key) && !exemptKeys.has(key));
    const ranked: Array<{ entry: FetchedEntry<T>; position: number }> = [];
    // Deduplicated in task order: the first copy in it is the one kept.
    for (const listing of this.deduplicationService.deduplicate(
      pagesByTask.flat(2).map((row) => rows.toListing(row)),
    )) {
      const posting = rowByKey.get(postingKey(listing.source, listing.id));
      if (posting && !unrelated(listing)) {
        ranked.push({
          entry: {
            posting,
            listing,
            copies: mergedCopies(listing, posting, rowByKey),
          },
          position: earliestPosition(listing, positions),
        });
      }
    }
    const entries = ranked
      .sort((a, b) => a.position - b.position)
      .map(({ entry }) => entry);
    return { entries, raw: found.length, failures, skippedTasks };
  }

  /**
   * Fetches one page of a task (page 1 through `search` unless the provider
   * pages), within what is left of the task's `deadline`, and stores it.
   *
   * Every listing is kept whatever its age, for every provider and the
   * public board; the max posting age (`JOBS_MAX_POSTING_AGE_DAYS`) only
   * sets whether a page that cost a request counts as recent
   * (`FetchedPage.current`), which decides whether a further page is
   * asked for. A task for one Location country keeps only the listings
   * open to it ({@link isOpenToCountry}): a remote listing restricted to
   * other countries is not stored, whatever the provider returned. A
   * listing with a salary but no currency gets the provider's
   * `defaultSalaryCurrency`, when it declares one.
   *
   * A page of stored postings (`ProviderPage.postings`: a warm board site
   * answers from the catalog) is used as it is: the same filters keep or
   * drop each posting with its listing, and nothing is written (no upsert,
   * so no `last_seen_at` either). It is always current, whatever its
   * dates.
   *
   * @throws JobProviderError when the call fails or times out, or the
   *   provider answers something that is not a list
   */
  private async fetchPage(
    task: FanOutTask,
    page: number,
    deadline: number,
    client: SearchClient | undefined,
  ): Promise<FetchedPage> {
    const { provider, query } = task;
    const search: SearchQuery =
      Object.keys(query.filters).length > 0
        ? { query: query.text, filters: { ...query.filters } }
        : { query: query.text };
    const paged = !!providerTraits(provider).paging && !!provider.searchPage;

    const result = await this.withTimeout<ProviderPage>(
      provider.source,
      async (signal, callDeadline) => {
        const callOptions = client
          ? { signal, deadline: callDeadline, client }
          : { signal, deadline: callDeadline };
        if (paged && provider.searchPage) {
          return provider.searchPage(search, { ...callOptions, page });
        }
        const listings = await provider.search(search, callOptions);
        return { listings, hasMore: false };
      },
      Math.max(0, deadline - Date.now()),
    );

    const listings: unknown = result?.listings;
    if (!Array.isArray(listings)) {
      throw new JobProviderError(
        provider.source,
        'invalid_response',
        'Provider returned a non-array result',
      );
    }

    const present = (listings as Array<JobListing | null>).filter(
      (listing): listing is JobListing => !!listing,
    );

    const country = query.filters.country;
    const defaultCurrency = providerTraits(provider).defaultSalaryCurrency;
    const eligible = present.filter(
      (listing) => country === undefined || isOpenToCountry(listing, country),
    );
    if (eligible.length < present.length) {
      this.logger.debug(
        `${provider.source} "${query.text}" ${country ?? ''}: ${present.length - eligible.length} of ${present.length} listings dropped, not open to the Location country`,
      );
    }
    const stored = storedPostingsOf(result, listings as JobListing[]);
    const cutoff = Date.now() - this.maxPostingAgeMs;
    const newest = result.newestPostedAt?.getTime();

    return {
      rows: stored
        ? eligible.flatMap((listing) => stored.get(listing) ?? [])
        : await this.postings.upsertListings(
            eligible.map((listing) =>
              defaultCurrency && withoutCurrency(listing)
                ? { ...listing, salaryCurrency: defaultCurrency }
                : listing,
            ),
          ),
      hasMore: result.hasMore === true,
      // A page of stored postings costs no quota: its age never ends the paging.
      current:
        stored !== undefined ||
        (newest !== undefined && !Number.isNaN(newest)
          ? newest >= cutoff
          : present.length === 0 ||
            present.some((listing) => postedSince(listing, cutoff))),
      listingIds: present.map((listing) => listing.id),
      incomplete: result.incomplete === true,
    };
  }

  /**
   * Whether a task reads pages after the first: only in a user's run
   * (`budgetUserId`), and only from a provider with `paging`.
   */
  private pagesFurther(task: FanOutTask, pagingUser?: string): boolean {
    return pagingUser !== undefined && !!providerTraits(task.provider).paging;
  }

  /**
   * Whether a task reads page 1 only of a provider a run reads more pages
   * of: the task does not page ({@link pagesFurther}: the public board,
   * the legacy search), and the provider has `paging` with more than one
   * page allowed (its `maxPages` and `JOBS_MAX_PAGES_PER_QUERY`). A
   * provider that never pages has one page for every search, so its page
   * is the full answer.
   */
  private readsFirstPageOnly(task: FanOutTask, pagingUser?: string): boolean {
    const paging = providerTraits(task.provider).paging;
    return (
      !!paging &&
      Math.min(paging.maxPages, this.maxPagesPerQuery) > 1 &&
      !this.pagesFurther(task, pagingUser)
    );
  }

  /**
   * Whether a run's task stops at page 1 whatever page 1 says: the task
   * pages ({@link pagesFurther}) a provider with more than one page
   * allowed, but {@link reservePage} would refuse page 2 now, as the
   * user's count of the provider in the current budget window is already
   * at the paging share (`JOBS_PAGING_BUDGET_MAX_CALLS`, and always at a
   * share of 0). It only reads the budget: nothing is reserved.
   */
  private pagingShareSpent(task: FanOutTask, pagingUser?: string): boolean {
    const paging = providerTraits(task.provider).paging;
    if (
      pagingUser === undefined ||
      !paging ||
      Math.min(paging.maxPages, this.maxPagesPerQuery) <= 1
    ) {
      return false;
    }
    const budget = this.providerBudgets
      .get(pagingUser)
      ?.get(normalizeSource(task.provider.source));
    const used =
      budget && Date.now() - budget.windowStart < PROVIDER_BUDGET_WINDOW_MS
        ? budget.used
        : 0;
    return used + 1 > this.pagingBudgetCalls;
  }

  /**
   * Fetches the pages after the first of a task while every rule holds:
   * the page is within the provider's `paging.maxPages` and
   * `JOBS_MAX_PAGES_PER_QUERY`; the previous page said more follow, was
   * current (see `FetchedPage.current`: it held a recent posting, or it
   * was a page of stored postings, which costs no quota and is never too
   * old) and added a listing no earlier page had (a provider that ignores
   * the page answers the same jobs); the paging share of the user's budget
   * of the provider affords the page ({@link reservePage}); and the task's
   * deadline has not passed. A page that fails ends the paging without
   * failing the task: what was fetched is kept. A page the request queue
   * refused before sending it gives its reservation back and is not
   * counted. A page that found the provider's allowance used up also
   * leaves the fetch unlogged (`TaskFetch.allowanceUsedUp`), and so does
   * an `incomplete` page (see {@link logFetch}).
   *
   * The page limits and what the previous page said (no more follow,
   * nothing recent, nothing new) are the fetch's natural end: any run with
   * the same words stops at the same page, so the fetch is logged under
   * the task's full key. A stop by the paging share, the deadline or a
   * page that failed or was not sent is this run's own: the fetch is
   * logged under the partial key ({@link PARTIAL_FILTER_KEY_SUFFIX},
   * `TaskFetch.logKey`), which a later run that can page does not read, so
   * it pages again (a run whose paging share is spent reads it:
   * {@link pagingShareSpent}).
   *
   * @returns how many page requests were made
   */
  private async fetchMorePages(
    fetched: TaskFetch,
    userId: string,
    client: SearchClient | undefined,
  ): Promise<number> {
    const { task } = fetched;
    const paging = providerTraits(task.provider).paging;
    if (!paging) {
      return 0;
    }
    const lastPage = Math.min(paging.maxPages, this.maxPagesPerQuery);
    const source = normalizeSource(task.provider.source);
    const seenListings = new Set(fetched.pages[0].listingIds);
    const seenRows = new Set(fetched.pages[0].rows.map((row) => row.id));
    let addedNew = true;
    let calls = 0;

    // Set when the paging stops before its natural end.
    let stoppedEarly = false;

    for (let page = 2; page <= lastPage; page++) {
      const previous = fetched.pages[fetched.pages.length - 1];
      if (!previous.hasMore || !previous.current || !addedNew) {
        break;
      }
      if (Date.now() >= fetched.deadline) {
        stoppedEarly = true;
        break;
      }
      const reservation = this.reservePage(userId, source);
      if (reservation === null) {
        this.logger.debug(
          `${source} "${task.query.text}": paging stopped at page ${page - 1}, the paging share of the provider budget is spent`,
        );
        stoppedEarly = true;
        break;
      }
      let next: FetchedPage;
      try {
        next = await this.fetchPage(task, page, fetched.deadline, client);
      } catch (error) {
        stoppedEarly = true;
        const notSent = error instanceof JobProviderError && error.notSent;
        if (notSent) {
          this.releasePage(userId, source, reservation);
        } else {
          calls += 1;
        }
        if (isAllowanceUsedUp(error)) {
          fetched.allowanceUsedUp = true;
          this.logger.debug(
            `${source} skipped "${task.query.text}" page ${page}: allowance used up; keeping the ${page - 1} fetched, unlogged`,
          );
        } else if (notSent) {
          this.logger.debug(
            `${source} "${task.query.text}": page ${page} not sent (${this.describeError(error)}); keeping the ${page - 1} fetched`,
          );
        } else {
          this.logger.warn(
            `${source} "${task.query.text}": page ${page} failed (${this.describeError(error)}); keeping the ${page - 1} fetched`,
          );
        }
        break;
      }
      calls += 1;
      addedNew =
        next.listingIds.length === 0 ||
        next.listingIds.some((id) => !seenListings.has(id));
      next.listingIds.forEach((id) => seenListings.add(id));
      // A posting that moved down a page while paging is kept once.
      const rows = next.rows.filter((row) => !seenRows.has(row.id));
      rows.forEach((row) => seenRows.add(row.id));
      fetched.pages.push({ ...next, rows });
    }
    if (stoppedEarly) {
      fetched.logKey = `${task.query.filterKey}${PARTIAL_FILTER_KEY_SUFFIX}`;
    }
    return calls;
  }

  /**
   * Reserves one page after the first from the user's budget of `source`,
   * only while the used count stays within the paging share
   * (`JOBS_PAGING_BUDGET_MAX_CALLS`); the rest of the budget is kept for
   * the first pages of the user's next runs.
   *
   * @returns the budget window the page was counted in, or null when the
   *   paging share is spent
   */
  private reservePage(userId: string, source: string): number | null {
    const now = Date.now();
    this.sweepProviderBudgets(now);
    const budgets =
      this.providerBudgets.get(userId) ?? new Map<string, ProviderBudget>();
    const current = budgets.get(source);
    const budget =
      current && now - current.windowStart < PROVIDER_BUDGET_WINDOW_MS
        ? current
        : { windowStart: now, used: 0 };
    if (budget.used + 1 > this.pagingBudgetCalls) {
      return null;
    }
    budgets.set(source, {
      windowStart: budget.windowStart,
      used: budget.used + 1,
    });
    this.providerBudgets.delete(userId);
    this.providerBudgets.set(userId, budgets);
    return budget.windowStart;
  }

  /** Gives back a page reserved in `windowStart` that was never sent. */
  private releasePage(
    userId: string,
    source: string,
    windowStart: number,
  ): void {
    const budget = this.providerBudgets.get(userId)?.get(source);
    if (budget && budget.windowStart === windowStart && budget.used > 0) {
      budget.used -= 1;
    }
  }

  /**
   * Logs a task's fetch under its `logKey`: the posting ids of every page,
   * in order. Only a successful first page gets here, so a failed task is
   * retried next time. A fetch whose later page found the allowance used
   * up is not logged either, nor one with a page the provider marked
   * `incomplete` (its postings are kept and returned; the next search asks
   * again).
   */
  private async logFetch({
    task,
    pages,
    allowanceUsedUp,
    logKey,
  }: TaskFetch): Promise<void> {
    if (allowanceUsedUp) {
      return;
    }
    const { provider, query } = task;
    if (pages.some((page) => page.incomplete)) {
      this.logger.debug(
        `${provider.source} "${query.text}": answer incomplete; keeping its ${pages.length} page(s), unlogged`,
      );
      return;
    }
    try {
      await this.queryLog.record(
        provider.source,
        query.text,
        logKey,
        pages.flatMap((page) => page.rows.map((row) => row.id)),
      );
    } catch (error) {
      // The postings are stored and returned; without the log entry the next
      // identical search just calls the provider again.
      this.logger.warn(
        `Could not log ${provider.source} query "${query.text}": ${this.describeError(error)}`,
      );
    }
  }

  /**
   * The searches one provider gets: queries that would send an empty search
   * dropped, the filters it does not honour removed, and repeats collapsed.
   *
   * Repeats are worth removing rather than tolerating: provider calls are
   * metered, and two identical queries buy two billed calls whose results
   * deduplication then throws away. Queries are identical when their
   * query-log keys are: the same text up to case and whitespace, and the same
   * supported country and remote filter.
   *
   * @param supported - The provider's `supportedSearchFilters`.
   */
  private fetchQueries(
    queries: SearchQuery[],
    supported: readonly ProviderSearchFilter[],
  ): FetchQuery[] {
    if (!Array.isArray(queries)) {
      return [];
    }

    const seen = new Set<string>();
    const unique: FetchQuery[] = [];

    for (const query of queries) {
      if (typeof query?.query !== 'string' || query.query.trim() === '') {
        continue;
      }

      const filters = supportedFilters(query.filters, supported);
      const filterKey = this.queryLog.filterKey(filters);
      const key = `${this.queryLog.queryKey(query.query)}|${filterKey}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      unique.push({ text: query.query.trim(), filters, filterKey });
    }

    return unique;
  }

  /**
   * The searches each provider would make a request for: its
   * {@link fetchQueries}, without providers that require an end user when
   * there is none, and without the searches its `canSearch` declines.
   */
  private plannedTasks(
    queries: SearchQuery[],
    providers: JobProvider[],
    context: SearchPlanContext,
  ): FanOutTask[] {
    const tasks: FanOutTask[] = [];
    for (const provider of providers) {
      if (providerTraits(provider).requiresClient && !context.hasClient) {
        continue;
      }
      for (const query of this.fetchQueries(
        queries,
        this.searchFiltersOf(provider),
      )) {
        const search: SearchQuery =
          Object.keys(query.filters).length > 0
            ? { query: query.text, filters: { ...query.filters } }
            : { query: query.text };
        if (provider.canSearch?.(search, context) !== false) {
          tasks.push({ provider, query });
        }
      }
    }
    return tasks;
  }

  /** The search filters a provider honours; every one by default. */
  private searchFiltersOf(
    provider: JobProvider,
  ): readonly ProviderSearchFilter[] {
    return providerTraits(provider).searchFilters;
  }

  /** Query-log freshness of a provider: its own TTL, else the log's. */
  private queryLogTtlOf(provider: JobProvider): number {
    const ttl = providerTraits(provider).queryLogTtlMs;
    return typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0
      ? ttl
      : this.queryLog.ttlMs;
  }

  /**
   * Drops expired budgets (at most once per window) and, past
   * {@link PROVIDER_BUDGET_MAX_USERS}, the least recently active ones.
   */
  private sweepProviderBudgets(now: number): void {
    if (now - this.lastBudgetSweep >= PROVIDER_BUDGET_WINDOW_MS) {
      this.lastBudgetSweep = now;
      for (const [userId, budgets] of this.providerBudgets) {
        for (const [source, budget] of budgets) {
          if (now - budget.windowStart >= PROVIDER_BUDGET_WINDOW_MS) {
            budgets.delete(source);
          }
        }
        if (budgets.size === 0) {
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
   * provider stops its request and any retries. The call also gets the
   * deadline (epoch ms) at which that happens, so a provider that queues
   * requests can refuse one that could not start in time.
   *
   * `Promise.allSettled` waits for every task, so an unbounded provider call
   * would stall the whole search. The timer is always cleared so a fast
   * provider never holds the event loop open.
   */
  private async withTimeout<T>(
    source: string,
    call: (signal: AbortSignal, deadline: number) => Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const controller = new AbortController();
    const deadline = Date.now() + timeoutMs;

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
        Promise.resolve().then(() => call(controller.signal, deadline)),
        timeout,
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Whether a listing is remote. Stored listings always carry the flag (the
   * provider's, else inferred at upsert); a listing without one is not.
   */
  private isRemoteListing(job: JobListing): boolean {
    return job.isRemote === true;
  }

  /** Every source a listing is attributable to, lowercased. */
  private sourcesOf(job: JobListing): string[] {
    const sources = job.sourceTags?.length ? job.sourceTags : [job.source];
    return sources
      .filter((source): source is string => typeof source === 'string')
      .map((source) => source.trim().toLowerCase());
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
 * Whether a provider call failed because the provider's allowance is used
 * up (`quota_exhausted`): skipped quietly, never reported as a failure.
 */
function isAllowanceUsedUp(error: unknown): boolean {
  return error instanceof JobProviderError && error.kind === 'quota_exhausted';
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

/**
 * The postings of deduplicated entries, in order, and the copies merged
 * into each kept one (by its id; kept postings without copies are absent).
 */
function postingsAndCopies(
  entries: readonly FetchedEntry[],
): Pick<FetchPostingsResult, 'postings' | 'copies'> {
  const copies: Record<string, string[]> = {};
  for (const entry of entries) {
    if (entry.copies.length > 0) {
      copies[entry.posting.id] = entry.copies;
    }
  }
  return { postings: entries.map((entry) => entry.posting), copies };
}

/**
 * Runs `deliver` for the partial results of a search
 * ({@link FetchPostingsOptions.onPartial}) as `notify` is called: at most
 * one run at a time, the first at once, each next one at least
 * {@link PARTIAL_RESULTS_INTERVAL_MS} after the start of the previous one.
 * Notifies that come while a run is going or waiting fold into one more run.
 * `deliver` must not reject.
 *
 * `close` cancels a waiting run and waits for the one going; after it
 * nothing runs and no timer is left.
 */
function coalescedDelivery(deliver: () => Promise<void>): {
  notify: () => void;
  close: () => Promise<void>;
} {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let pending = false;
  let closed = false;
  let lastStart = Number.NEGATIVE_INFINITY;

  const schedule = (): void => {
    if (closed || !pending || timer !== undefined || running) {
      return;
    }
    const wait = lastStart + PARTIAL_RESULTS_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      start();
    } else {
      timer = setTimeout(start, wait);
    }
  };
  const start = (): void => {
    timer = undefined;
    pending = false;
    lastStart = Date.now();
    running = deliver().finally(() => {
      running = undefined;
      schedule();
    });
  };

  return {
    notify: () => {
      pending = true;
      schedule();
    },
    close: async () => {
      closed = true;
      pending = false;
      clearTimeout(timer);
      timer = undefined;
      await running;
    },
  };
}

/**
 * The earliest round-robin position of a deduplicated listing's copies:
 * the kept one and every provider id it carries in `sourceIds`, looked up
 * in `positions` (each posting's first index in {@link interleavePages},
 * by {@link postingKey}). So a job keeps the rank of its best placed
 * copy, whichever copy survives.
 */
function earliestPosition(
  listing: JobListing,
  positions: ReadonlyMap<string, number>,
): number {
  let earliest =
    positions.get(postingKey(listing.source, listing.id)) ??
    Number.POSITIVE_INFINITY;
  for (const [source, id] of Object.entries(listing.sourceIds ?? {})) {
    earliest = Math.min(
      earliest,
      positions.get(postingKey(source, id)) ?? Number.POSITIVE_INFINITY,
    );
  }
  return earliest;
}

/** Whether `source` is one of the board index's sites. */
function isBoardSite(source: string): boolean {
  return (BOARD_SITES as readonly string[]).includes(source);
}

/**
 * The stored posting of each listing of a page that carries them
 * (`ProviderPage.postings`, one per listing in the same order), or
 * undefined when the page carries none or not one per listing (its
 * listings are then stored as any provider's).
 */
function storedPostingsOf(
  page: ProviderPage,
  listings: readonly JobListing[],
): Map<JobListing, JobPosting> | undefined {
  const postings = page.postings;
  if (!Array.isArray(postings) || postings.length !== listings.length) {
    return undefined;
  }
  return new Map(listings.map((listing, index) => [listing, postings[index]]));
}

/** Whether a listing gives a salary but no currency for it. */
function withoutCurrency(listing: JobListing): boolean {
  return (
    (typeof listing.salaryMin === 'number' ||
      typeof listing.salaryMax === 'number') &&
    !listing.salaryCurrency?.trim()
  );
}

/**
 * `rows` cut into pages of `pageSize` (one page when there is no size).
 */
function inPages<T>(rows: T[], pageSize?: number): T[][] {
  if (!pageSize || pageSize <= 0) {
    return [rows];
  }
  const pages: T[][] = [];
  for (let start = 0; start < rows.length; start += pageSize) {
    pages.push(rows.slice(start, start + pageSize));
  }
  return pages;
}

/**
 * The rows of every task in round-robin order: the first pages of all
 * tasks interleaved one row at a time (in task order), then all second
 * pages, and so on. The order is the run's relevance rank, so the top of
 * a run spans every query and provider, and trimming the feed from the
 * bottom takes from all of them. It is the display order only: which copy
 * of a duplicate survives follows the task order (see
 * `JobSearchService.entriesOf`).
 */
function interleavePages<T>(pagesByTask: T[][][]): T[] {
  const rows: T[] = [];
  const depth = Math.max(0, ...pagesByTask.map((pages) => pages.length));
  for (let page = 0; page < depth; page++) {
    const lists = pagesByTask.map((pages) => pages[page] ?? []);
    const longest = Math.max(0, ...lists.map((list) => list.length));
    for (let position = 0; position < longest; position++) {
      for (const list of lists) {
        if (position < list.length) {
          rows.push(list[position]);
        }
      }
    }
  }
  return rows;
}

/**
 * Whether a listing was posted at or after `cutoff` (epoch ms); an undated
 * listing counts as recent.
 */
function postedSince(listing: JobListing, cutoff: number): boolean {
  const posted = new Date(listing.postedDate).getTime();
  return Number.isNaN(posted) || posted >= cutoff;
}

/** {@link isOpenToCountry} of a stored posting. */
function rowOpenToCountry(
  row: Pick<JobPosting, 'remote_scope' | 'location_restrictions'>,
  country: string,
): boolean {
  return isOpenToCountry(
    {
      remoteScope: (row.remote_scope ?? undefined) as RemoteScope | undefined,
      locationRestrictions: row.location_restrictions,
    },
    country,
  );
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
