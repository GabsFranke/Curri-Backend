import type { JobsUserSettings } from '@prisma/client';
import {
  AUTO_SCORE_DEFAULT,
  AUTO_SCORE_DEFAULT_LIMIT_CENTS,
  AUTO_SCORE_MAX_LIMIT_CENTS,
  AUTO_SCORE_MIN_LIMIT_CENTS,
} from '../core/jobs-dashboard.constants';

/** A user's scoring settings as the services use them. */
export interface ScoreSettings {
  /** Score what each search run finds (snapshotted per search run). */
  autoScore: boolean;
  /** Per-search auto-score limit, in estimated cents. */
  limitCents: number;
  /** When the user last saved them; null = the defaults were never changed. */
  updatedAt: Date | null;
}

/**
 * The scoring settings of a settings row; the defaults (on, $1.00) when
 * the user has no row. A stored limit outside the bounds is clamped.
 */
export function toScoreSettings(
  row: Pick<
    JobsUserSettings,
    'auto_score' | 'auto_score_limit_cents' | 'score_settings_updated_at'
  > | null,
): ScoreSettings {
  if (!row) {
    return {
      autoScore: AUTO_SCORE_DEFAULT,
      limitCents: AUTO_SCORE_DEFAULT_LIMIT_CENTS,
      updatedAt: null,
    };
  }
  return {
    autoScore: row.auto_score,
    limitCents: Math.min(
      AUTO_SCORE_MAX_LIMIT_CENTS,
      Math.max(AUTO_SCORE_MIN_LIMIT_CENTS, row.auto_score_limit_cents),
    ),
    updatedAt: row.score_settings_updated_at,
  };
}
