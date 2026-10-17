import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { JobListing } from '../../types/job.types';
import {
  ExtractionAbortedError,
  RequirementExtraction,
  RequirementExtractorService,
} from '../extraction/requirement-extractor.service';
import {
  JobMatchScore,
  MatchJobsHooks,
  MatchJobsResult,
  MAX_JOBS_PER_MATCH,
} from './matching.types';
import { MatchJudgeService } from './match-judge.service';
import {
  buildProfileInput,
  hasSearchSignal,
  profileFingerprint,
} from './profile-input';

/**
 * How many jobs of one `matchJobs` batch are evaluated at once (each: its
 * posting reading, then its judge call).
 *
 * The model calls of the whole process are capped apart from this: the
 * quality-model extractions by `JOBS_EXTRACTION_MAX_INFLIGHT` (default 3;
 * four in parallel once exceeded a Bedrock account's per-minute quota for
 * that model) and the fast-model judge calls by `JOBS_JUDGE_MAX_INFLIGHT`
 * (default 6), card batches first in both. The default of 4 per run keeps
 * the judge, which every job calls, busy while cached jobs skip the
 * extraction; set `JOBS_MATCH_CONCURRENCY` (1 to 8) to change it.
 * Throttled calls are retried with backoff either way.
 */
export const DEFAULT_MATCH_CONCURRENCY = 4;
const MAX_MATCH_CONCURRENCY = 8;

/** Extraction parallelism from `JOBS_MATCH_CONCURRENCY`, clamped to 1..8. */
export function matchConcurrency(
  raw: string | undefined = process.env.JOBS_MATCH_CONCURRENCY,
): number {
  const parsed = Number(raw);
  if (raw === undefined || raw.trim() === '' || !Number.isInteger(parsed)) {
    return DEFAULT_MATCH_CONCURRENCY;
  }
  return Math.min(MAX_MATCH_CONCURRENCY, Math.max(1, parsed));
}

/** What extracting and judging one job produced. */
interface JobOutcome {
  /** Null when the job could not be scored. */
  score: JobMatchScore | null;
  /** The tokens of its extraction and judge calls, one entry each. */
  usage: TokenUsage[];
  fromCache: boolean;
}

/**
 * The whole profile as the models read it ({@link MatchingService.readProfile}):
 * the match judge and the search query calls.
 */
export interface ModelProfile {
  /** `buildProfileInput` of the ACTIVE items: the models' profile block. */
  input: string;
  /** `profileFingerprint` of those items, stored with each score. */
  fingerprint: string;
  /** How many items it holds. */
  items: number;
  /**
   * It has something to build searches from: experience, skills or
   * about-me text ({@link hasSearchSignal}).
   */
  hasSearchSignal: boolean;
}

@Injectable()
export class MatchingService {
  constructor(
    private readonly profileVersionService: ProfileVersionService,
    private readonly requirementExtractor: RequirementExtractorService,
    private readonly logger: LoggerService,
    private readonly judge: MatchJudgeService,
  ) {
    this.logger.log('MatchingService initialized');
  }

  /**
   * Score a batch of job listings against a user's profile.
   *
   * The profile is read once for the batch. Each job's requirements come
   * from the posting reading (cached, else extracted; bounded by
   * {@link matchConcurrency}), then one judge call
   * (`MatchJudgeService.judge`) reads the whole profile, the job and its
   * requirement list and returns the score.
   *
   * A job whose extraction throws or falls back to keyword extraction, or
   * whose judge reply cannot be read (after one retry) or whose judge call
   * fails, is returned in `failed` rather than with a zero score, because a
   * zero would be indistinguishable from a genuine "you match nothing here".
   * The tokens of every call that returned are reported either way.
   *
   * @param userId - Auth0 user ID whose profile is scored
   * @param jobs - listings to score, at most {@link MAX_JOBS_PER_MATCH}
   * @param hooks - progress callbacks, a cancel signal and the priority;
   *   the scores are the same without them
   * @throws RangeError when more than {@link MAX_JOBS_PER_MATCH} jobs are given
   * @throws the reason of `hooks.signal` once it is aborted
   */
  async matchJobs(
    userId: string,
    jobs: JobListing[],
    hooks: MatchJobsHooks = {},
  ): Promise<MatchJobsResult> {
    if (jobs.length > MAX_JOBS_PER_MATCH) {
      throw new RangeError(
        `matchJobs accepts at most ${MAX_JOBS_PER_MATCH} jobs, got ${jobs.length}`,
      );
    }

    if (!jobs.length) {
      this.logger.log('matchJobs called with no jobs, returning empty result');
      return {
        matches: [],
        failed: [],
        usage: [],
        cachedJobs: 0,
        extractedJobs: 0,
      };
    }

    const profile = await this.readProfile(userId);
    // A count only: profile text stays out of logs that carry the user id.
    this.logger.log(
      `Judging ${jobs.length} job(s) for user ${userId} against ${profile.items} profile item(s)`,
    );

    const outcomes = await this.mapWithConcurrency(
      jobs,
      matchConcurrency(),
      async (job) => {
        const outcome = await this.evaluateJob(profile, job, hooks);
        if (!hooks.onJobEvaluated) return outcome;
        try {
          await hooks.onJobEvaluated({
            job,
            score: outcome.score && { ...outcome.score },
            usage: [...outcome.usage],
            fromCache: outcome.fromCache,
          });
        } catch (error) {
          this.logger.error(
            `onJobEvaluated hook failed for job "${job.title}" (${job.id}): ${(error as Error).message}`,
            (error as Error).stack,
          );
        }
        return outcome;
      },
      () => hooks.signal?.aborted === true,
    );

    // A cancelled match returns no result.
    hooks.signal?.throwIfAborted();

    const matches: JobMatchScore[] = [];
    const failed: JobListing[] = [];
    const usage: TokenUsage[] = [];
    let cachedJobs = 0;

    outcomes.forEach((outcome, index) => {
      usage.push(...outcome.usage);
      if (!outcome.score) {
        failed.push(jobs[index]);
        return;
      }
      matches.push(outcome.score);
      if (outcome.fromCache) cachedJobs++;
    });
    matches.sort((a, b) => b.overall - a.overall);

    this.logger.log(
      `Scored ${matches.length}/${jobs.length} job(s); ` +
        `top match ${matches[0]?.overall ?? 0}%`,
    );

    return {
      matches,
      failed,
      usage,
      cachedJobs,
      extractedJobs: matches.length - cachedJobs,
    };
  }

  /**
   * The user's ACTIVE profile items as the models read them, in a stable
   * order (section, then creation, then id), and their fingerprint: what
   * a batch is judged against, read once per batch, what the billing
   * estimate sizes the judge calls from, and what the search queries are
   * built from. Makes no LLM call.
   */
  async readProfile(userId: string): Promise<ModelProfile> {
    const items = [
      ...(await this.profileVersionService.getActiveProfile(userId)),
    ].sort(
      (a, b) =>
        a.section_type.localeCompare(b.section_type) ||
        a.created_at.getTime() - b.created_at.getTime() ||
        a.id.localeCompare(b.id),
    );
    return {
      input: buildProfileInput(items),
      fingerprint: profileFingerprint(items.map((item) => item.id)),
      items: items.length,
      hasSearchSignal: hasSearchSignal(items),
    };
  }

  /**
   * Evaluate one job: its requirements from the posting reading, then the
   * judge. Never throws: a failure leaves the job unscored (logged), with
   * the tokens of the calls that returned, so one bad job cannot discard a
   * page of otherwise good matches. A model call that timed out
   * (`MODEL_CALL_TIMEOUT_MS`) is such a failure. Both calls get
   * `hooks.signal`, so a cancelled match aborts the calls in flight; an
   * extraction aborted after a call of it returned reports that call's
   * tokens ({@link ExtractionAbortedError}), as the judge does.
   */
  private async evaluateJob(
    profile: ModelProfile,
    job: JobListing,
    hooks: MatchJobsHooks,
  ): Promise<JobOutcome> {
    const priority = hooks.priority ?? 'normal';
    let extraction: RequirementExtraction;
    try {
      extraction = await this.requirementExtractor.extractRequirementsWithUsage(
        job,
        { priority, signal: hooks.signal },
      );
    } catch (error) {
      this.logJobFailure(
        hooks,
        `Failed to extract requirements for job "${job.title}" (${job.id})`,
        error,
      );
      return {
        score: null,
        // The provider billed the calls that returned before the abort.
        usage: error instanceof ExtractionAbortedError ? [error.usage] : [],
        fromCache: false,
      };
    }

    const usage = extraction.usage ? [extraction.usage] : [];
    const { fromCache } = extraction;

    if (extraction.fallback) {
      this.logger.warn(
        `Requirements for job "${job.title}" (${job.id}) fell back to keyword extraction; not scoring it`,
      );
      return { score: null, usage, fromCache };
    }

    try {
      const judged = await this.judge.judge(
        profile.input,
        job,
        extraction.requirements.requirements,
        priority,
        hooks.signal,
      );
      usage.push(...judged.usage);
      if (!judged.score) {
        return { score: null, usage, fromCache };
      }
      return {
        score: {
          ...judged.score,
          jobId: job.id,
          source: job.source,
          jobTitle: job.title,
          company: job.company,
          profileFingerprint: profile.fingerprint,
        },
        usage,
        fromCache,
      };
    } catch (error) {
      this.logJobFailure(
        hooks,
        `Failed to judge job "${job.title}" (${job.id})`,
        error,
      );
      return { score: null, usage, fromCache };
    }
  }

  /**
   * Logs the failed call of one job: as an error with its stack, unless
   * `hooks.signal` was aborted (the match stopped, so the calls in flight
   * were aborted, an expected end): then at debug, with no stack.
   */
  private logJobFailure(
    hooks: MatchJobsHooks,
    message: string,
    error: unknown,
  ): void {
    if (hooks.signal?.aborted) {
      this.logger.debug(
        `${message}: aborted, the match stopped (${(error as Error).message})`,
      );
      return;
    }
    this.logger.error(
      `${message}: ${(error as Error).message}`,
      (error as Error).stack,
    );
  }

  /**
   * Map over items with a bounded number of in-flight operations.
   *
   * Results are written back by index, so output order always mirrors input
   * order regardless of which jobs finish first. Once `shouldStop` returns
   * true no runner takes another item (items in flight finish), and the
   * indexes never taken stay empty.
   */
  private async mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<R>,
    shouldStop: () => boolean = () => false,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;

    const runners = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        for (;;) {
          if (shouldStop()) return;
          const index = cursor++;
          if (index >= items.length) return;
          results[index] = await worker(items[index]);
        }
      },
    );

    await Promise.all(runners);
    return results;
  }
}
