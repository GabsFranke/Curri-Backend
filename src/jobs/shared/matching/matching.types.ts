import { MatchScore } from '../../types/job.types';

/**
 * The slice of a user's profile that the matcher actually scores against.
 *
 * Built once per {@link MatchingService.matchJobs} call and reused for every
 * job in the batch, so the profile is read from the database exactly once
 * regardless of how many listings are being scored.
 */
export interface UserMatchProfile {
  /** Flattened skill names from every SKILLS category on the profile. */
  skills: string[];
  /** Years of professional experience, overlapping roles merged. */
  yearsOfExperience: number;
  /**
   * Title of the most recent role, falling back to the stated target title
   * from ABOUT_ME. Null when the profile has neither.
   */
  currentRoleTitle: string | null;
  /**
   * Normalized keywords drawn from employers, role titles and experience
   * descriptions. Stands in for the structured industry tags the design
   * assumed — the profile schema has no industry field, so domain signal is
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
 * listing a score belongs to. `jobId` restores that link, and the matched and
 * missing skill lists make the headline percentage explainable in the UI
 * rather than an opaque number.
 */
export interface JobMatchScore extends MatchScore {
  /** Identifier of the scored listing, from {@link JobListing.id}. */
  jobId: string;
  /** Job title, denormalized so callers can render without re-joining. */
  jobTitle: string;
  /** Company name, denormalized for the same reason. */
  company: string;
  /** One-sentence, human-readable explanation of the fit. */
  fitInsight: string;
  /** Required skills the candidate demonstrably has. */
  matchedMustHaveSkills: string[];
  /** Required skills the candidate is missing — the gap to close. */
  missingMustHaveSkills: string[];
  /** Preferred skills the candidate has. */
  matchedNiceToHaveSkills: string[];
  /** Preferred skills the candidate is missing. */
  missingNiceToHaveSkills: string[];
}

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
