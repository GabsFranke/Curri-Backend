import { MAX_JOBS_PER_MATCH } from '../../shared/matching/matching.types';

/** Most postings the one-time free match scores. */
export const FREE_MATCH_JOB_LIMIT = 25;

/** Most postings one paid match run scores. */
export const PAID_MATCH_JOB_LIMIT = MAX_JOBS_PER_MATCH;

/** Filled profile sections needed for the free match. */
export const PROFILE_SECTIONS_REQUIRED = 3;

/** Transaction description of a match run charge. */
export const MATCH_CHARGE_DESCRIPTION = 'Jobs For You: job matching';

/** Transaction description of a query suggestion charge. */
export const SUGGEST_CHARGE_DESCRIPTION = 'Jobs For You: query suggestions';

/** How long a billed suggestion holds `jobs_user_settings.suggest_started_at`. */
export const SUGGEST_LOCK_MS = 120_000;

/** How long a tailor holds `user_job_states.tailor_started_at`. */
export const TAILOR_LOCK_MS = 120_000;

/**
 * Feed rows kept per user: after each search run, older rows beyond this
 * many are deleted unless they hold a user action or a match score.
 */
export const FEED_MAX_POSTINGS = 2000;
