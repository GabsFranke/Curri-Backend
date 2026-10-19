import { MAX_JOBS_PER_MATCH } from '../../shared/matching/matching.types';

/**
 * The free scores every user has: any score (a card's Score, the Score
 * dialog, auto-score) takes from them first, one per job, until all are
 * used; a free run gives back the jobs it did not score.
 */
export const FREE_SCORES = 25;

/**
 * Most postings one paid match run scores when they are listed by id (the
 * largest feed page, so "unscored on this page" always fits).
 */
export const PAID_MATCH_JOB_LIMIT = MAX_JOBS_PER_MATCH;

/** Most posting ids one `ids` selection may list. */
export const MAX_SELECTION_IDS = MAX_JOBS_PER_MATCH;

/**
 * Most postings one match run holds: a `filters` or `top` selection, or an
 * auto-score run. It is scored in chunks of {@link MAX_JOBS_PER_MATCH}.
 */
export const MAX_JOBS_PER_RUN = 200;

/**
 * Extra rows a server-resolved selection reads past its cap, so the
 * postings dropped for a description too short to score rarely leave it
 * short of the cap.
 */
export const SELECTION_READ_SLACK = 10;

/**
 * Filled profile sections every score needs, free or paid (a score compares
 * the job with the profile): below it a score request is 422
 * `PROFILE_EMPTY` and auto-score skips (`profile_incomplete`).
 */
export const PROFILE_SECTIONS_REQUIRED = 1;

/** Auto-score of a user who never changed the scoring settings. */
export const AUTO_SCORE_DEFAULT = true;

/** Per-search auto-score limit (estimated cents) of such a user. */
export const AUTO_SCORE_DEFAULT_LIMIT_CENTS = 100;

/** Lowest per-search auto-score limit: always covers one typical job. */
export const AUTO_SCORE_MIN_LIMIT_CENTS = 10;

/**
 * Highest per-search auto-score limit: above it the
 * {@link MAX_JOBS_PER_RUN} cap binds first.
 */
export const AUTO_SCORE_MAX_LIMIT_CENTS = 500;

/** Most queued and running match runs one user may have. */
export const MAX_ACTIVE_RUNS_PER_USER = 20;

/** Most postings waiting or scoring in one user's match runs. */
export const MAX_ACTIVE_JOBS_PER_USER = 500;

/**
 * How long a match run may wait queued: an older queued run is cancelled
 * (`EXPIRED`) at its next claim or sweep, so it never charges hours after
 * the user left.
 */
export const QUEUE_MAX_WAIT_MS = 2 * 60 * 60 * 1000;

/**
 * Most postings a queued single-lane (per-card) run collects before the
 * next card click starts a new run.
 */
export const SINGLE_LANE_COALESCE_MAX = 10;

/**
 * Age of a queued run, in a lane with no running run, from which the queue
 * sweeper pumps its lane.
 */
export const QUEUE_SWEEP_STALE_HEAD_MS = 30_000;

/** Transaction description of a match run charge. */
export const MATCH_CHARGE_DESCRIPTION = 'Jobs For You: job matching';

/** Transaction description of a query suggestion charge. */
export const SUGGEST_CHARGE_DESCRIPTION = 'Jobs For You: query suggestions';

/** Transaction description of a paid query build (once the free scores are used). */
export const BUILD_CHARGE_DESCRIPTION =
  'Jobs For You: searches built from the profile';

/** How long a billed suggestion holds `jobs_user_settings.suggest_started_at`. */
export const SUGGEST_LOCK_MS = 120_000;

/** How long a tailor holds `user_job_states.tailor_started_at`. */
export const TAILOR_LOCK_MS = 120_000;

/**
 * Feed rows kept per user: after each search run, older rows beyond this
 * many are deleted unless they hold a user action or a match score.
 */
export const FEED_MAX_POSTINGS = 2000;
