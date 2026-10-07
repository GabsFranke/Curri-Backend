import {
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CvService } from '../../cv/cv.service';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { JobSearchFiltersDto } from '../dto/job-search-filters.dto';
import { JobMatchScoreDto } from '../dto/job-match-score.dto';
import {
  jobKey,
  toJobListingDto,
  toJobMatchScoreDto,
} from '../dto/job.mappers';
import {
  jobNotFoundError,
  jobsHttpError,
  mapJobsError,
} from '../dto/jobs-http-errors';
import { JobCacheService } from '../shared/cache/job-cache.service';
import { RequirementExtractorService } from '../shared/extraction/requirement-extractor.service';
import { sanitizeUntrustedText } from '../shared/llm/untrusted-text.util';
import { MatchingService } from '../shared/matching/matching.service';
import {
  JobMatchScore,
  MAX_JOBS_PER_MATCH,
  MatchJobsResult,
} from '../shared/matching/matching.types';
import { JobSearchService } from '../shared/services/job-search.service';
import type { JobListing } from '../types/job.types';
import {
  DEFAULT_PAGE_SIZE,
  JobAggregateResult,
  JobRef,
  JobSearchOptions,
  ResolveJobsResult,
} from '../types/job-search.types';
import {
  DashboardSearchRequestDto,
  TailorCvRequestDto,
} from './dto/dashboard-requests.dto';
import {
  BuiltQueriesDto,
  DashboardJobSearchResponseDto,
  LastSearchDto,
  MatchEstimateDto,
  MatchResponseDto,
  SearchStatusDto,
  SkippedJobDto,
  SuggestQueriesResponseDto,
  TailorCvResponseDto,
} from './dto/dashboard-responses.dto';
import { HiddenJobsService } from './hidden-jobs.service';
import { JobMatchResultsService } from './job-match-results.service';
import { ChargeSummary, JobsBillingService } from './jobs-billing.service';
import {
  JobsUserStateService,
  LAST_SEARCH_PREFERENCE,
} from './jobs-user-state.service';
import { QueryBuilderService, QuerySuggestions } from './query-builder.service';

/** Most jobs the one-time free match scores (A6). */
export const FREE_MATCH_JOB_LIMIT = 25;

/** Most jobs one paid match scores (A6). */
export const PAID_MATCH_JOB_LIMIT = MAX_JOBS_PER_MATCH;

/** Filled profile sections needed for the free match. */
export const PROFILE_SECTIONS_REQUIRED = 3;

/** Longest job description written to a CV. */
export const TAILOR_DESCRIPTION_MAX_CHARS = 20000;

/** Transaction descriptions of the billed jobs features. */
export const MATCH_CHARGE_DESCRIPTION = 'Jobs For You: job matching';
export const SUGGEST_CHARGE_DESCRIPTION = 'Jobs For You: query suggestions';

const TAILOR_CV_NAME_MAX_CHARS = 120;
const TAILOR_FIELD_MAX_CHARS = 500;
const TAILOR_URL_MAX_CHARS = 2048;

/**
 * `modelUsed` of a keyword-fallback row cached before fallbacks stopped being
 * cached. The extractor treats such a row as a miss, so the estimate does too.
 */
const KEYWORD_FALLBACK_MODEL = 'keyword-fallback';

/**
 * Orchestrates the authenticated Jobs For You endpoints (contract 3.4):
 * status, query building, search, match estimate, billed or free matching,
 * hide and tailor.
 */
@Injectable()
export class DashboardJobsService {
  /**
   * Users with a billed operation (match or query suggestions) running on
   * this instance. One at a time per user: stops a double click (or a client
   * retry) from paying twice, racing the free-match claim, or spending the
   * same balance twice between pre-check and deduction.
   */
  private readonly billedOperationsInProgress = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSearchService: JobSearchService,
    private readonly matchingService: MatchingService,
    private readonly requirementExtractor: RequirementExtractorService,
    private readonly jobCache: JobCacheService,
    private readonly cvService: CvService,
    private readonly userState: JobsUserStateService,
    private readonly billing: JobsBillingService,
    private readonly matchResults: JobMatchResultsService,
    private readonly hiddenJobs: HiddenJobsService,
    private readonly queryBuilder: QueryBuilderService,
    private readonly logger: LoggerService,
  ) {}

  /** `GET search-status`. Makes no LLM call. */
  async getStatus(userId: string): Promise<SearchStatusDto> {
    const [
      freeMatchUsed,
      profileSectionsFilled,
      savedSearchesCount,
      savedJobsCount,
      preferences,
    ] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.userState.countFilledSections(userId),
      this.prisma.savedJobSearch.count({ where: { auth0_user_id: userId } }),
      this.prisma.savedJob.count({ where: { auth0_user_id: userId } }),
      this.userState.getPreferences(userId),
    ]);
    const lastSearch = readLastSearch(preferences[LAST_SEARCH_PREFERENCE]);

    return {
      freeMatchAvailable:
        !freeMatchUsed && profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED,
      freeMatchUsed,
      profileSectionsFilled,
      profileSectionsRequired: PROFILE_SECTIONS_REQUIRED,
      freeMatchJobLimit: FREE_MATCH_JOB_LIMIT,
      paidMatchJobLimit: PAID_MATCH_JOB_LIMIT,
      savedSearchesCount,
      savedJobsCount,
      hasPreviousSearch: lastSearch !== null,
      lastSearch,
      providers: this.jobSearchService.getRegisteredSources(),
    };
  }

  /** `POST queries/build`. Free; see {@link QueryBuilderService.buildInitialQueries}. */
  async buildQueries(userId: string): Promise<BuiltQueriesDto> {
    const freeMatchUsed = await this.userState.isFreeMatchUsed(userId);
    return this.queryBuilder.buildInitialQueries(userId, freeMatchUsed);
  }

  /**
   * `POST queries/suggest`. Billed: pre-check the estimated cost (402 on
   * shortfall), call the fast model, then deduct the actual usage. 409
   * `MATCH_IN_PROGRESS` while another billed operation runs for the user.
   */
  async suggestQueries(
    userId: string,
    existingQueries: string[],
  ): Promise<SuggestQueriesResponseDto> {
    return this.withBilledOperationLock(userId, () =>
      this.runSuggestQueries(userId, existingQueries),
    );
  }

  private async runSuggestQueries(
    userId: string,
    existingQueries: string[],
  ): Promise<SuggestQueriesResponseDto> {
    await this.billing.assertSufficientBalance(
      userId,
      this.billing.estimateSuggestCostCents(),
    );

    let result: QuerySuggestions;
    try {
      result = await this.queryBuilder.suggestQueries(userId, existingQueries);
    } catch (error) {
      this.logger.error(
        `Query suggestions failed for user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new ServiceUnavailableException(
        'Query suggestions are temporarily unavailable. Try again later.',
      );
    }

    const charge = await this.billing.chargeUsage(
      userId,
      result.usage ? [result.usage] : [],
      SUGGEST_CHARGE_DESCRIPTION,
      { suggestions: result.suggestions.length },
    );
    return { suggestions: result.suggestions, charge };
  }

  /**
   * `POST search`. Free. Fan-out (cached per provider and query), dedup,
   * hidden-job exclusion, filters, sort, then one page. `matches` holds the
   * stored scores of the page's jobs. Page 1 is recorded as the last search.
   */
  async search(
    userId: string,
    request: DashboardSearchRequestDto,
  ): Promise<DashboardJobSearchResponseDto> {
    const queries = dedupeSearchQueries(request.queries);
    const filters = request.filters;
    this.assertKnownSources(filters?.sources);

    const page = request.page ?? 1;
    const limit = request.limit ?? DEFAULT_PAGE_SIZE;
    const searchedAt = new Date().toISOString();

    let aggregated: JobAggregateResult;
    try {
      aggregated = await this.jobSearchService.aggregate(
        // Only `remote: true` narrows the provider call; `false` is applied by
        // the post-filter so it shares the unfiltered cache entry.
        queries.map((query) => ({
          query,
          filters: filters?.remote === true ? { remote: true } : undefined,
        })),
        userId,
        { refresh: request.refresh === true },
      );
    } catch (error) {
      throw mapJobsError(error);
    }
    const { listings, degraded, failures } = aggregated;

    const scores = await this.matchResults.getForJobs(
      userId,
      listings.map(toRef),
    );
    const scoreOf = (job: JobListing): number | undefined =>
      scores.get(jobKey(job.source, job.id))?.overall;

    const options: JobSearchOptions = {
      filters: {
        remote: filters?.remote,
        salaryMin: filters?.salaryMin,
        sources: filters?.sources,
        matchTier: filters?.matchTier,
      },
      matchScoreResolver: scoreOf,
    };
    const sorted = this.jobSearchService.sortListings(
      this.jobSearchService.applyFilters(listings, options),
      request.sort ?? 'relevance',
      scoreOf,
    );
    const result = this.jobSearchService.paginate(
      sorted,
      (page - 1) * limit,
      limit,
    );

    const matches: Record<string, JobMatchScoreDto> = {};
    for (const job of result.jobs) {
      const key = jobKey(job.source, job.id);
      const score = scores.get(key);
      if (score) {
        matches[key] = score;
      }
    }

    if (page === 1) {
      await this.recordLastSearch(userId, queries, filters, searchedAt);
    }

    return {
      jobs: result.jobs.map((job) => toJobListingDto(job, { snippet: true })),
      total: result.total,
      page,
      limit: result.limit,
      hasMore: result.hasMore,
      degraded,
      failures: failures.map((failure) => ({
        provider: failure.provider,
        query: failure.query,
        reason: failure.reason,
      })),
      matches,
      searchedAt,
    };
  }

  /**
   * `POST match/estimate`. Makes no LLM and no provider call: refs are
   * resolved from the listing cache only, and refs missing from it count as
   * uncached.
   */
  async estimate(userId: string, jobs: JobRef[]): Promise<MatchEstimateDto> {
    const refs = uniqueRefs(jobs);
    const [freeMatchUsed, profileSectionsFilled, resolved, scored, balance] =
      await Promise.all([
        this.userState.isFreeMatchUsed(userId),
        this.userState.countFilledSections(userId),
        this.jobSearchService.resolveJobs(refs, { allowProviderFetch: false }),
        this.matchResults.getForJobs(userId, refs),
        this.billing.getBalanceCents(userId),
      ]);
    const cachedJobs = await this.countCachedRequirements(resolved.found);

    const freeMatchEligible =
      profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED;
    const free = !freeMatchUsed && freeMatchEligible;
    const uncachedJobs = Math.max(0, refs.length - cachedJobs);
    const estimatedCostCents = free
      ? 0
      : this.billing.estimateMatchCostCents(uncachedJobs, refs.length);

    return {
      totalJobs: refs.length,
      cachedJobs,
      uncachedJobs,
      alreadyScoredJobs: scored.size,
      free,
      freeMatchUsed,
      freeMatchEligible,
      profileSectionsFilled,
      maxJobs: free ? FREE_MATCH_JOB_LIMIT : PAID_MATCH_JOB_LIMIT,
      estimatedCostCents,
      balanceCents: balance,
      sufficientBalance: free || balance >= estimatedCostCents,
    };
  }

  /**
   * `POST match`. One billed operation per user at a time (409
   * `MATCH_IN_PROGRESS`).
   *
   * - Free path (unused free match and 3+ filled sections): claims the free
   *   match before any LLM call, creates no transaction, and releases the
   *   claim only when no job was scored and no LLM tokens were spent. A lost
   *   claim falls back to the paid path unless `expectFree`.
   * - `expectFree`: 409 `FREE_MATCH_UNAVAILABLE` before any LLM call when the
   *   free match cannot be granted; never falls back to paid.
   * - Paid path: 402 when the estimate exceeds the balance, then ONE
   *   deduction of the summed cost of every LLM call, including calls for
   *   jobs whose extraction failed.
   * - Refs come from the listing cache first; the rest are looked up at the
   *   provider only after the checks above, counted against the user's
   *   provider budget (429 `PROVIDER_BUDGET_EXCEEDED`).
   */
  async match(
    userId: string,
    jobs: JobRef[],
    expectFree = false,
  ): Promise<MatchResponseDto> {
    return this.withBilledOperationLock(userId, () =>
      this.runMatch(userId, uniqueRefs(jobs), expectFree),
    );
  }

  /** `POST :source/:jobId/hide`. Idempotent. */
  async hide(userId: string, ref: JobRef): Promise<void> {
    this.assertKnownSources([ref.source]);
    await this.hiddenJobs.hide(userId, ref.source, ref.jobId);
  }

  /** `DELETE :source/:jobId/hide`. Idempotent. */
  async unhide(userId: string, ref: JobRef): Promise<void> {
    await this.hiddenJobs.unhide(userId, ref.source, ref.jobId);
  }

  /**
   * `POST :source/:jobId/tailor`. Writes the job onto a new CV (from
   * `templateId`, which must be public or the user's own: 404
   * `TEMPLATE_NOT_FOUND` otherwise) or an existing one (`cvId`). Does not
   * create a `CvApplication` (A2): applying is a separate action.
   */
  async tailor(
    userId: string,
    ref: JobRef,
    request: TailorCvRequestDto,
  ): Promise<TailorCvResponseDto> {
    if (!request.templateId === !request.cvId) {
      throw jobsHttpError(
        'TAILOR_TARGET_INVALID',
        HttpStatus.BAD_REQUEST,
        'Send exactly one of templateId and cvId',
      );
    }

    if (request.templateId) {
      await this.assertTemplateUsable(userId, request.templateId);
    }

    let job: JobListing | null;
    try {
      job = await this.jobSearchService.getJob(ref.source, ref.jobId, {
        userId,
      });
    } catch (error) {
      throw mapJobsError(error);
    }
    if (!job) {
      throw jobNotFoundError();
    }

    const tailored = {
      jobTitle: cleanLine(job.title),
      companyName: cleanLine(job.company),
      jobDescription: sanitizeUntrustedText(
        job.description,
        TAILOR_DESCRIPTION_MAX_CHARS,
      ),
      jobPostUrl: cleanLine(job.url, TAILOR_URL_MAX_CHARS),
    };

    if (request.templateId) {
      const cvName = request.cvName ?? defaultCvName(tailored);
      const created = await this.cvService.createCvDraft(
        userId,
        request.templateId,
        cvName,
        tailored.jobDescription,
        tailored.jobTitle,
        tailored.companyName,
        tailored.jobPostUrl || undefined,
      );
      if (!created.success) {
        throw created.error;
      }
      return {
        cvId: created.data.id,
        cvName: created.data.cv_name ?? cvName,
        created: true,
        job: tailored,
      };
    }

    const updated = await this.cvService.patchCvMetadata(
      userId,
      request.cvId as string,
      {
        job_title: tailored.jobTitle,
        company_name: tailored.companyName,
        job_description: tailored.jobDescription,
        job_post_url: tailored.jobPostUrl,
      },
    );
    if (!updated.success) {
      throw updated.error;
    }
    return {
      cvId: updated.data.id,
      cvName: updated.data.cv_name ?? '',
      created: false,
      job: tailored,
    };
  }

  private async runMatch(
    userId: string,
    refs: JobRef[],
    expectFree: boolean,
  ): Promise<MatchResponseDto> {
    const [freeMatchUsed, profileSectionsFilled] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.userState.countFilledSections(userId),
    ]);
    const freeEligible =
      !freeMatchUsed && profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED;

    if (expectFree && !freeEligible) {
      throw freeMatchUnavailable(
        freeMatchUsed
          ? 'The free match has already been used.'
          : `Fill at least ${PROFILE_SECTIONS_REQUIRED} profile sections to unlock the free match.`,
      );
    }
    if (freeEligible && refs.length > FREE_MATCH_JOB_LIMIT) {
      if (expectFree) {
        throw freeMatchUnavailable(
          `The free match scores at most ${FREE_MATCH_JOB_LIMIT} jobs.`,
        );
      }
      throw jobsHttpError(
        'MATCH_LIMIT_EXCEEDED',
        HttpStatus.BAD_REQUEST,
        `The free match scores at most ${FREE_MATCH_JOB_LIMIT} jobs.`,
        { maxJobs: FREE_MATCH_JOB_LIMIT },
      );
    }

    // Cache first: nothing reaches a provider before the eligibility checks
    // above and, on the paid path, the balance pre-check.
    const cached = await this.jobSearchService.resolveJobs(refs, {
      allowProviderFetch: false,
    });
    if (!freeEligible) {
      await this.assertMatchAffordable(userId, cached.found, refs.length);
    }
    const fetched = await this.resolveFromProviders(userId, cached.missing);
    const found = [...cached.found, ...fetched.found];
    const skipped: SkippedJobDto[] = fetched.missing.map((ref) => ({
      source: ref.source,
      jobId: ref.jobId,
      reason: 'NOT_FOUND',
    }));
    if (found.length === 0) {
      return {
        matches: [],
        skipped,
        charge: {
          free: false,
          costCents: 0,
          promptTokens: 0,
          completionTokens: 0,
          jobsMatched: 0,
          cachedJobs: 0,
        },
      };
    }

    let free = freeEligible;
    if (free && !(await this.userState.claimFreeMatch(userId))) {
      // Claimed concurrently, for example by another instance.
      if (expectFree) {
        throw freeMatchUnavailable('The free match has already been used.');
      }
      free = false;
      await this.assertMatchAffordable(userId, found, found.length);
    }

    let result: MatchJobsResult;
    try {
      result = await this.matchingService.matchJobs(userId, found);
    } catch (error) {
      if (free) {
        await this.releaseFreeMatch(userId);
      }
      throw error;
    }
    if (free && result.matches.length === 0 && result.usage.length === 0) {
      // Nothing scored and no tokens spent. Once tokens are spent the claim
      // stays used, or failing extractions would buy unlimited free LLM calls.
      await this.releaseFreeMatch(userId);
    }

    for (const job of result.failed) {
      skipped.push({
        source: job.source,
        jobId: job.id,
        reason: 'EXTRACTION_FAILED',
      });
    }

    const jobsMatched = result.matches.length;
    const charge: ChargeSummary = free
      ? {
          free: true,
          costCents: 0,
          promptTokens: sumTokens(result, 'promptTokens'),
          completionTokens: sumTokens(result, 'completionTokens'),
        }
      : await this.billing.chargeUsage(
          userId,
          result.usage,
          MATCH_CHARGE_DESCRIPTION,
          {
            jobsMatched,
            cachedJobs: result.cachedJobs,
            extractedJobs: result.extractedJobs,
            failedJobs: result.failed.length,
          },
        );

    // Stored only after the charge went through: a failed charge must not
    // leave paid-for scores behind.
    const scoredAt = new Date();
    await this.persistMatches(userId, result.matches, found, scoredAt);

    return {
      matches: result.matches.map((match) =>
        toJobMatchScoreDto(match, scoredAt),
      ),
      skipped,
      charge: { ...charge, jobsMatched, cachedJobs: result.cachedJobs },
    };
  }

  /**
   * 404 `TEMPLATE_NOT_FOUND` unless the template exists and is public or
   * owned by the user. `CvService.createCvDraft` only checks existence.
   */
  private async assertTemplateUsable(
    userId: string,
    templateId: string,
  ): Promise<void> {
    const template = await this.prisma.template.findFirst({
      where: {
        id: templateId,
        OR: [{ is_public: true }, { auth0_user_id: userId }],
      },
      select: { id: true },
    });
    if (!template) {
      throw jobsHttpError(
        'TEMPLATE_NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'Template not found',
      );
    }
  }

  /**
   * Runs `operation` as the user's only billed operation on this instance,
   * or fails with 409 `MATCH_IN_PROGRESS` (the contract code for both match
   * and suggest). The lock is always released.
   */
  private async withBilledOperationLock<T>(
    userId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (this.billedOperationsInProgress.has(userId)) {
      throw jobsHttpError(
        'MATCH_IN_PROGRESS',
        HttpStatus.CONFLICT,
        'A match or query suggestion is already running for this account. Wait for it to finish.',
      );
    }
    this.billedOperationsInProgress.add(userId);
    try {
      return await operation();
    } finally {
      this.billedOperationsInProgress.delete(userId);
    }
  }

  /**
   * 402 when the estimated cost of matching `totalJobs` jobs exceeds the
   * balance. Jobs not among `resolved` count as needing extraction, as in
   * {@link estimate}.
   */
  private async assertMatchAffordable(
    userId: string,
    resolved: JobListing[],
    totalJobs: number,
  ): Promise<void> {
    const cachedJobs = await this.countCachedRequirements(resolved);
    await this.billing.assertSufficientBalance(
      userId,
      this.billing.estimateMatchCostCents(
        Math.max(0, totalJobs - cachedJobs),
        totalJobs,
      ),
    );
  }

  /**
   * Looks refs up at their providers, counted against the user's provider
   * budget (429 `PROVIDER_BUDGET_EXCEEDED` when spent).
   */
  private async resolveFromProviders(
    userId: string,
    refs: JobRef[],
  ): Promise<ResolveJobsResult> {
    if (refs.length === 0) {
      return { found: [], missing: [] };
    }
    try {
      return await this.jobSearchService.resolveJobs(refs, { userId });
    } catch (error) {
      throw mapJobsError(error);
    }
  }

  /**
   * Stores the scores. A storage failure is logged and does not fail the
   * request: the scores (already paid for) are still returned.
   */
  private async persistMatches(
    userId: string,
    matches: JobMatchScore[],
    jobs: JobListing[],
    scoredAt: Date,
  ): Promise<void> {
    const hashes = new Map(
      jobs.map((job) => [
        jobKey(job.source, job.id),
        this.requirementExtractor.hashFor(job),
      ]),
    );
    try {
      await this.matchResults.upsertMany(userId, matches, hashes, scoredAt);
    } catch (error) {
      this.logger.error(
        `Could not store ${matches.length} match result(s) for user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /** Gives the free match back; a failure is logged, never thrown. */
  private async releaseFreeMatch(userId: string): Promise<void> {
    try {
      await this.userState.releaseFreeMatch(userId);
      this.logger.log(`Released the free match of user ${userId}`);
    } catch (error) {
      this.logger.error(
        `Could not release the free match of user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /** Jobs whose requirements are cached (fresh, not a keyword fallback). */
  private async countCachedRequirements(jobs: JobListing[]): Promise<number> {
    if (jobs.length === 0) {
      return 0;
    }
    const hashes = jobs.map((job) => this.requirementExtractor.hashFor(job));
    const cached = await this.jobCache.getByHashes(hashes);
    return hashes.filter((hash) => {
      const entry = cached.get(hash);
      return !!entry && entry.requirements.modelUsed !== KEYWORD_FALLBACK_MODEL;
    }).length;
  }

  /** Records page 1 of a search; a failure is logged, never thrown. */
  private async recordLastSearch(
    userId: string,
    queries: string[],
    filters: JobSearchFiltersDto | undefined,
    searchedAt: string,
  ): Promise<void> {
    try {
      await this.userState.setPreference(userId, LAST_SEARCH_PREFERENCE, {
        queries,
        filters: toStoredFilters(filters),
        searchedAt,
      });
    } catch (error) {
      this.logger.error(
        `Could not record the last search of user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /** 400 `UNKNOWN_SOURCE` for a source no provider is registered for. */
  private assertKnownSources(sources: string[] | undefined): void {
    if (!sources?.length) {
      return;
    }
    const registered = this.jobSearchService.getRegisteredSources();
    const unknown = sources.find((source) => !registered.includes(source));
    if (unknown !== undefined) {
      throw jobsHttpError(
        'UNKNOWN_SOURCE',
        HttpStatus.BAD_REQUEST,
        `Unknown job source: ${unknown}`,
      );
    }
  }
}

/** 409 `FREE_MATCH_UNAVAILABLE` (critic fix C6). */
function freeMatchUnavailable(message: string) {
  return jobsHttpError('FREE_MATCH_UNAVAILABLE', HttpStatus.CONFLICT, message);
}

/** Distinct refs by `source:jobId`, first occurrence kept. */
function uniqueRefs(refs: JobRef[]): JobRef[] {
  const seen = new Set<string>();
  const unique: JobRef[] = [];
  for (const ref of refs) {
    const key = jobKey(ref.source, ref.jobId);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push({ source: ref.source, jobId: ref.jobId });
    }
  }
  return unique;
}

/** Search queries with case-insensitive, whitespace-collapsed repeats removed. */
function dedupeSearchQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of queries) {
    const query = raw.replace(/\s+/g, ' ').trim();
    const key = query.toLowerCase();
    if (query && !seen.has(key)) {
      seen.add(key);
      unique.push(query);
    }
  }
  return unique;
}

function toRef(job: JobListing): JobRef {
  return { source: job.source, jobId: job.id };
}

/** Filters as stored in the last search; `{}` when none (critic fix C7). */
function toStoredFilters(
  filters: JobSearchFiltersDto | undefined,
): Prisma.InputJsonObject {
  const stored: Record<string, Prisma.InputJsonValue> = {};
  if (typeof filters?.remote === 'boolean') stored.remote = filters.remote;
  if (typeof filters?.salaryMin === 'number') {
    stored.salaryMin = filters.salaryMin;
  }
  if (filters?.sources) stored.sources = [...filters.sources];
  if (filters?.matchTier) stored.matchTier = filters.matchTier;
  return stored;
}

/** The stored last search, or null when absent or malformed. */
function readLastSearch(
  value: Prisma.JsonValue | undefined,
): LastSearchDto | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const { queries, filters, searchedAt } = value;
  if (
    !Array.isArray(queries) ||
    queries.length === 0 ||
    typeof searchedAt !== 'string'
  ) {
    return null;
  }
  return {
    queries: queries.filter(
      (query): query is string => typeof query === 'string',
    ),
    filters: isJsonObject(filters) ? (filters as JobSearchFiltersDto) : {},
    searchedAt,
  };
}

function isJsonObject(
  value: Prisma.JsonValue | undefined,
): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One line of untrusted text: control chars stripped, whitespace collapsed. */
function cleanLine(text: unknown, maxLength = TAILOR_FIELD_MAX_CHARS): string {
  return sanitizeUntrustedText(text, maxLength).replace(/\s+/g, ' ').trim();
}

/** `<title> at <company>`, at most 120 chars. */
function defaultCvName(job: { jobTitle: string; companyName: string }): string {
  const name =
    [job.jobTitle, job.companyName].filter(Boolean).join(' at ') ||
    'Tailored CV';
  return name.slice(0, TAILOR_CV_NAME_MAX_CHARS).trim();
}

function sumTokens(
  result: MatchJobsResult,
  key: 'promptTokens' | 'completionTokens',
): number {
  return result.usage.reduce((total, usage) => total + usage[key], 0);
}
