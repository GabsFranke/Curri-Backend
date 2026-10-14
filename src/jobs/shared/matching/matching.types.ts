import { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { JobListing } from '../../types/job.types';
import type { ExtractionPriority } from '../extraction/requirement-extractor.service';
import type { JudgedScore } from './match-judge.reply';

/**
 * A derived view of a user's profile (skills, years, role titles,
 * employers, domain keywords) that the search query builder and the search
 * draft read ({@link MatchingService.buildUserProfile}). Scoring reads the
 * whole profile instead (the match judge).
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
 * A scored job: the stored score ({@link JudgedScore}) with the listing it
 * belongs to, so a caller can tell which job a score is once the array is
 * sorted by `overall`.
 */
export interface JobMatchScore extends JudgedScore {
  /** Identifier of the scored listing, from {@link JobListing.id}. */
  jobId: string;
  /** Provider of the scored listing, from {@link JobListing.source}. */
  source: string;
  /** Job title, denormalized so callers can render without re-joining. */
  jobTitle: string;
  /** Company name, denormalized for the same reason. */
  company: string;
  /**
   * Fingerprint of the profile the judge read (`profileFingerprint` of its
   * ACTIVE version ids), stored with the score: a later profile edit makes
   * it outdated for the reason `profile`.
   */
  profileFingerprint: string;
}

/** Result of {@link MatchingService.matchJobs}. */
export interface MatchJobsResult {
  /** Scored jobs, sorted by `overall`, highest first. */
  matches: JobMatchScore[];
  /**
   * Jobs that could not be scored: the extraction threw or fell back to
   * keyword extraction, or the judge's reply could not be read. They are
   * never scored or persisted.
   */
  failed: JobListing[];
  /**
   * Tokens of every LLM call that returned a response (including unusable
   * ones), one entry each: extractions and judge calls.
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
  /** The job's score; null when it could not be scored (it ends up in `failed`). */
  score: JobMatchScore | null;
  /**
   * Tokens of the job's LLM calls that returned a response: its extraction
   * and its judge calls, one entry each; empty when none did.
   */
  usage: TokenUsage[];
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
   * Priority of this batch's model calls for the process-wide slots (the
   * extraction and the judge limiters): `high` for a card scored on its
   * own, so it overtakes the waiting calls of bulk runs. Default `normal`.
   */
  priority?: ExtractionPriority;
}

/**
 * Most jobs one {@link MatchingService.matchJobs} call accepts. Every job
 * costs a judge call and every uncached one an extraction, so the batch size
 * bounds the cost of a single request. The match request DTO enforces the
 * same limit.
 */
export const MAX_JOBS_PER_MATCH = 50;
