import { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { JobListing, MatchScore } from '../../types/job.types';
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
 * A scored job, extending the shared {@link MatchScore} sub-scores with the
 * evidence behind them.
 *
 * The extra fields exist because a bare {@link MatchScore} is not usable by a
 * caller: once the array is sorted by `overall` there is no way to tell which
 * listing a score belongs to. `jobId` and `source` restore that link, and the
 * matched and missing skill lists make the headline percentage explainable in
 * the UI rather than an opaque number.
 */
export interface JobMatchScore extends MatchScore {
  /** Identifier of the scored listing, from {@link JobListing.id}. */
  jobId: string;
  /** Provider of the scored listing, from {@link JobListing.source}. */
  source: string;
  /** Job title, denormalized so callers can render without re-joining. */
  jobTitle: string;
  /** Company name, denormalized for the same reason. */
  company: string;
  /** One-sentence, human-readable explanation of the fit (at most 240 chars). */
  fitInsight: string;
  /** Required skills the candidate demonstrably has. */
  matchedMustHaveSkills: string[];
  /** Required skills the candidate is missing: the gap to close. */
  missingMustHaveSkills: string[];
  /** Preferred skills the candidate has. */
  matchedNiceToHaveSkills: string[];
  /** Preferred skills the candidate is missing. */
  missingNiceToHaveSkills: string[];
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
   * Tokens consumed by this request: one entry per extraction LLM call that
   * returned a response (including unusable ones) plus one entry for the
   * batched insight call when it returned a response.
   */
  usage: TokenUsage[];
  /** Scored jobs whose requirements came from the requirements cache. */
  cachedJobs: number;
  /** Scored jobs whose requirements were extracted during this request. */
  extractedJobs: number;
}

/** One job of a {@link MatchingService.matchJobs} batch, just evaluated. */
export interface JobEvaluatedEvent {
  job: JobListing;
  /**
   * A copy of the job's score with the provisional, deterministic fit
   * insight; the batched insight call later replaces it in the result only.
   * Null when the job could not be scored (it ends up in `failed`).
   */
  score: JobMatchScore | null;
  /** Tokens of the job's extraction call, null when none returned. */
  usage: TokenUsage | null;
  /** Whether the requirements came from the requirements cache. */
  fromCache: boolean;
  /**
   * The job's shadow v3 score, present only with `JOBS_SCORING_V3` on and
   * for a scored job: null when the user has no profile reading yet or v3
   * failed. Never shown or charged; stored next to today's score.
   */
  v3?: MatchV3Score | null;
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
   * Cancels the match. It is checked before each job's evaluation and
   * before the batched insight call: once aborted, no further job is
   * evaluated, jobs already in flight finish (and are reported), and
   * `matchJobs` rejects with the signal's reason instead of returning.
   */
  signal?: AbortSignal;
  /**
   * Priority of this batch's extraction calls for the process-wide model
   * slots (`RequirementExtractorService`): `high` for a card scored on its
   * own, so it overtakes the waiting calls of bulk runs. Default `normal`.
   */
  priority?: ExtractionPriority;
  /**
   * Epoch ms until which shadow scoring v3 (`JOBS_SCORING_V3`) may wait
   * for a fresh profile reading, so v3 is written in this run rather than
   * the next. Only the match run worker sets it: a match on an HTTP request
   * path must never wait. Unset: no wait (a missing reading is only started
   * in the background).
   */
  v3ReadingDeadline?: number;
}

/**
 * Most jobs one {@link MatchingService.matchJobs} call accepts. Every uncached
 * job costs a quality-model extraction, so the batch size bounds the cost of a
 * single request. The match request DTO enforces the same limit.
 */
export const MAX_JOBS_PER_MATCH = 50;

/**
 * Relative contribution of each sub-score to the overall percentage.
 *
 * Must sum to 1. Enforced by a unit test rather than at runtime, so a bad edit
 * fails the build instead of silently rescaling every match in production.
 */
export const MATCH_WEIGHTS = {
  mustHaveSkills: 0.5,
  niceToHaveSkills: 0.15,
  experience: 0.15,
  domain: 0.1,
  roleFit: 0.1,
} as const;

/**
 * Score used when a job states no requirement in a category.
 *
 * A job that names no domain cannot be a domain mismatch, so the category is
 * neutralized upward rather than scored as a failure. This mirrors
 * {@link SkillMatcherService.matchSkills}, which returns 100 for an empty
 * requirement list.
 */
export const NO_REQUIREMENT_SCORE = 100;
