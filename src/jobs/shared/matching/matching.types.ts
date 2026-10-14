import { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { JobListing } from '../../types/job.types';
import type { ExtractionPriority } from '../extraction/requirement-extractor.service';
import type { MatchV3Score } from './score-v3.util';

/**
 * The slice of a user's profile that the matcher actually scores against.
 *
 * Built once per {@link MatchingService.matchJobs} call and reused for every
 * job in the batch, so the profile is read from the database exactly once
 * regardless of how many listings are being scored.
 */
export interface UserMatchProfile {
  /** Distinct skill names from the SKILLS section, in profile order. */
  skills: string[];
  /** Years of professional experience, overlapping roles merged. */
  yearsOfExperience: number;
  /**
   * Title of the most recent role, falling back to a `target_job_title` on
   * ABOUT_ME when one is present. Null when the profile has neither.
   */
  currentRoleTitle: string | null;
  /**
   * Distinct EXPERIENCE role titles, most recent role first (ongoing roles
   * first, then by end date, then by start date).
   */
  roleTitles: string[];
  /** Distinct EXPERIENCE employer names, in the same recency order. */
  employers: string[];
  /**
   * Normalized keywords drawn from employers, role titles and experience
   * descriptions. Stands in for the structured industry tags the design
   * assumed: the profile schema has no industry field, so domain signal is
   * inferred from experience text instead.
   */
  domainKeywords: string[];
}

/**
 * A scored job: the stored score ({@link MatchV3Score}) with the listing it
 * belongs to, so a caller can tell which job a score is once the array is
 * sorted by `overall`.
 */
export interface JobMatchScore extends MatchV3Score {
  /** Identifier of the scored listing, from {@link JobListing.id}. */
  jobId: string;
  /** Provider of the scored listing, from {@link JobListing.source}. */
  source: string;
  /** Job title, denormalized so callers can render without re-joining. */
  jobTitle: string;
  /** Company name, denormalized for the same reason. */
  company: string;
  /**
   * Fingerprint of the profile the reading read; null for a fallback
   * reading, which read the profile as it was when the run started.
   */
  readingFingerprint: string | null;
}

/** Result of {@link MatchingService.matchJobs}. */
export interface MatchJobsResult {
  /** Scored jobs, sorted by `overall`, highest first. */
  matches: JobMatchScore[];
  /**
   * Jobs that could not be scored: the extraction threw, or it fell back to
   * keyword extraction. They are never scored or persisted.
   */
  failed: JobListing[];
  /**
   * Tokens of the extraction LLM calls that returned a response (including
   * unusable ones), one entry each, except the calls of the jobs in
   * `MatchJobsHooks.unbilledJobIds`.
   */
  usage: TokenUsage[];
  /**
   * Tokens of the profile reading call this batch made while it waited for
   * the reading, kept apart so the run decides whether it is billed; null
   * when the batch made none.
   */
  readingUsage: TokenUsage | null;
  /** Scored jobs whose requirements came from the requirements cache. */
  cachedJobs: number;
  /** Scored jobs whose requirements were extracted during this request. */
  extractedJobs: number;
}

/** One job of a {@link MatchingService.matchJobs} batch, just evaluated. */
export interface JobEvaluatedEvent {
  job: JobListing;
  /** The job's score; null when it could not be scored (it ends up in `failed`). */
  score: JobMatchScore | null;
  /**
   * Tokens of the job's extraction call; null when none returned, or the
   * job is in `MatchJobsHooks.unbilledJobIds`.
   */
  usage: TokenUsage | null;
  /** Whether the requirements came from the requirements cache. */
  fromCache: boolean;
}

/** Optional callbacks of {@link MatchingService.matchJobs}. */
export interface MatchJobsHooks {
  /**
   * Called once per job as soon as it is evaluated, in completion order,
   * and awaited before that worker takes its next job. A hook that throws
   * or rejects is logged and never changes the match result.
   */
  onJobEvaluated?(event: JobEvaluatedEvent): Promise<void> | void;
  /**
   * Cancels the match. It is checked before each job's evaluation: once
   * aborted, no further job is evaluated, jobs already in flight finish (and
   * are reported), and `matchJobs` rejects with the signal's reason instead
   * of returning.
   */
  signal?: AbortSignal;
  /**
   * Priority of this batch's extraction calls for the process-wide model
   * slots (`RequirementExtractorService`): `high` for a card scored on its
   * own, so it overtakes the waiting calls of bulk runs. Default `normal`.
   */
  priority?: ExtractionPriority;
  /**
   * Epoch ms until which the batch may wait for a fresh profile reading,
   * and make the reading call, so the scores of this run use it. Unset: the
   * stored reading (or the fallback) is used and no reading is started, as
   * when the run's agreed cost has no room for one.
   */
  readingDeadline?: number;
  /**
   * With `readingDeadline`: only wait for a reading another lane or
   * instance is making (one is under way), never ask for one, so no call
   * is made or billed. Set when the run's agreed cost has no room for a
   * reading call.
   */
  readingPollOnly?: boolean;
  /**
   * Listing ids (`JobListing.id`) whose extraction usage is not reported:
   * a refresh of scores made by an older scorer is a free platform upgrade.
   */
  unbilledJobIds?: ReadonlySet<string>;
  /**
   * Read the requirements cache whatever the age of its rows: a refresh
   * rescores content already extracted, so only a missing row costs an
   * extraction.
   */
  cachedRequirementsOnly?: boolean;
}

/**
 * Most jobs one {@link MatchingService.matchJobs} call accepts. Every uncached
 * job costs a quality-model extraction, so the batch size bounds the cost of a
 * single request. The match request DTO enforces the same limit.
 */
export const MAX_JOBS_PER_MATCH = 50;

/**
 * Score used when a job states no requirement in a category: a job with no
 * known role category is not a role mismatch (`roleCategoryFitScore`).
 */
export const NO_REQUIREMENT_SCORE = 100;
