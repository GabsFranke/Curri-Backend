import { Injectable } from '@nestjs/common';
import {
  JobMatchRun,
  JobsUserSettings,
  Prisma,
  ProfileItemStatus,
  SectionType,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { accountNotFoundError } from '../dto/jobs-http-errors';
import { SUGGEST_LOCK_MS } from './core/jobs-dashboard.constants';
import { isJsonObject } from './json-object.util';
import { ACTIVE_RUN_STATUSES } from './runs/dto/runs.dto';

/** `AppUser.preferences` key caching the first-time query build. */
export const INITIAL_QUERIES_PREFERENCE = 'jobs_initial_queries';

/** Preference keys this service may write. */
export type JobsPreferenceKey = typeof INITIAL_QUERIES_PREFERENCE;

/**
 * Single-item sections that exist with empty fields until the user fills
 * them in, so an ACTIVE row alone does not mean the section is filled.
 */
const CONTENT_CHECKED_SECTIONS = new Set<SectionType>([
  SectionType.ABOUT_ME,
  SectionType.SKILLS_SUMMARY,
]);

/**
 * Per-user Jobs For You state: the one-time free match claim, preference
 * entries (cached initial queries), profile completeness and the per-user
 * billed-operation lock.
 */
@Injectable()
export class JobsUserStateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /** The user's `preferences` object; `{}` when unset or not an object. */
  async getPreferences(userId: string): Promise<Prisma.JsonObject> {
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { preferences: true },
    });
    const preferences = user?.preferences;
    return isJsonObject(preferences) ? preferences : {};
  }

  /**
   * Number of distinct profile sections with at least one ACTIVE item.
   * ABOUT_ME and SKILLS_SUMMARY count only when their data holds at least one
   * non-empty string value.
   */
  async countFilledSections(userId: string): Promise<number> {
    const rows = await this.prisma.profileItemVersion.findMany({
      where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      distinct: ['section_type'],
      select: { section_type: true, data: true },
    });

    return rows.filter(
      (row) =>
        !CONTENT_CHECKED_SECTIONS.has(row.section_type) ||
        hasNonEmptyString(row.data),
    ).length;
  }

  /** Whether the user has already used (claimed) the free match. */
  async isFreeMatchUsed(userId: string): Promise<boolean> {
    const claim = await this.prisma.jobsFreeMatchClaim.findUnique({
      where: { auth0_user_id: userId },
      select: { auth0_user_id: true },
    });
    return claim !== null;
  }

  /**
   * Atomically claims the one-time free match.
   *
   * The claim is a row keyed by user id, so the insert itself is the lock:
   * of two concurrent claims (even on different instances) exactly one
   * succeeds, and the other hits the primary key.
   *
   * @returns `true` when this call claimed it, `false` when it was already used
   */
  async claimFreeMatch(userId: string): Promise<boolean> {
    try {
      await this.prisma.jobsFreeMatchClaim.create({
        data: { auth0_user_id: userId },
      });
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return false;
      }
      throw error;
    }
  }

  /** Gives the free match back (no job could be scored). Idempotent. */
  async releaseFreeMatch(userId: string): Promise<void> {
    await this.prisma.jobsFreeMatchClaim.deleteMany({
      where: { auth0_user_id: userId },
    });
  }

  /**
   * Sets one top-level `preferences` key with a single atomic jsonb merge, so
   * concurrent writers of other keys (for example the tutorial state) are
   * never overwritten by a stale read-modify-write.
   */
  async setPreference(
    userId: string,
    key: JobsPreferenceKey,
    value: Prisma.InputJsonValue,
  ): Promise<void> {
    const json = JSON.stringify(value);
    const updated = await this.prisma.$executeRaw`
      UPDATE "identity_billing"."app_users"
      SET preferences = (
            CASE WHEN jsonb_typeof(preferences) = 'object'
                 THEN preferences
                 ELSE '{}'::jsonb
            END
          ) || jsonb_build_object(${key}::text, ${json}::jsonb),
          updated_at = now()
      WHERE auth0_user_id = ${userId}
    `;
    if (updated !== 1) {
      this.logger.warn(
        `Preference ${key} not written: no app user row for ${userId}`,
      );
    }
  }

  /**
   * Atomically sets `preferences[key] = { pending: true, pendingSince }`
   * unless the key already holds a value: a result, or a pending marker
   * younger than `staleAfterMs`. It is a single conditional UPDATE, and
   * Postgres re-checks the WHERE clause on the row it locked, so of
   * concurrent callers exactly one gets `true`.
   *
   * @returns `true` when this call set the marker
   */
  async claimPendingPreference(
    userId: string,
    key: JobsPreferenceKey,
    staleAfterMs: number,
  ): Promise<boolean> {
    const now = Date.now();
    const marker = JSON.stringify({
      pending: true,
      pendingSince: new Date(now).toISOString(),
    });
    const staleBefore = new Date(now - staleAfterMs).toISOString();
    const updated = await this.prisma.$executeRaw`
      UPDATE "identity_billing"."app_users"
      SET preferences = (
            CASE WHEN jsonb_typeof(preferences) = 'object'
                 THEN preferences
                 ELSE '{}'::jsonb
            END
          ) || jsonb_build_object(${key}::text, ${marker}::jsonb),
          updated_at = now()
      WHERE auth0_user_id = ${userId}
        AND (
          jsonb_typeof(preferences) IS DISTINCT FROM 'object'
          OR preferences -> ${key}::text IS NULL
          OR (
            preferences -> ${key}::text ->> 'pending' = 'true'
            AND COALESCE(preferences -> ${key}::text ->> 'pendingSince', '') < ${staleBefore}
          )
        )
    `;
    return updated === 1;
  }

  /**
   * Removes `preferences[key]` if it still holds a pending marker, so a
   * later call can claim it again. A stored result is never removed.
   */
  async releasePendingPreference(
    userId: string,
    key: JobsPreferenceKey,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "identity_billing"."app_users"
      SET preferences = preferences - ${key}::text,
          updated_at = now()
      WHERE auth0_user_id = ${userId}
        AND jsonb_typeof(preferences) = 'object'
        AND preferences -> ${key}::text ->> 'pending' = 'true'
    `;
  }

  /**
   * Runs `fn` while holding the user's billed-operation lock, so the billed
   * operations of one user (match run starts, query suggestions) are
   * serialized across instances.
   *
   * One transaction: create the user's `jobs_user_settings` row if missing
   * (so there is a row to lock), lock it `FOR UPDATE`, then run `fn` with the
   * transaction client. `fn` must do every read and write of the operation
   * through `tx`; the lock is released when the transaction commits or rolls
   * back. The row is created with `INSERT ... ON CONFLICT DO NOTHING`, not a
   * Prisma `upsert`: Prisma runs `upsert({ update: {} })` as a SELECT then an
   * INSERT, so two first-time callers race and one fails with `P2002`. A row
   * created here holds the column defaults (an empty draft) with
   * `updated_at = created_at`. The row references `app_users`, so for a
   * user without one (an account deleted while the request was in flight)
   * the insert fails and this throws a 404 `ACCOUNT_NOT_FOUND` (the user id
   * is never in the message) without running `fn`.
   *
   * Errors are never caught here: an error thrown by `fn` rolls everything
   * back and is rethrown. A Postgres transaction that hit an error (for
   * example a `P2002` on `job_match_runs_one_active_per_user`) cannot run
   * another statement, so:
   * - inside `fn`, read the conflicting run first (see
   *   {@link activeMatchRun}) and throw the 409 with `details.runId` from
   *   that read, before inserting;
   * - handle a `P2002` only around this call, with a fresh query outside the
   *   transaction.
   */
  async withBilledOperationLock<T>(
    userId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      try {
        await tx.$executeRaw`
          INSERT INTO "user_content"."jobs_user_settings" (auth0_user_id, updated_at)
          VALUES (${userId}, CURRENT_TIMESTAMP)
          ON CONFLICT (auth0_user_id) DO NOTHING
        `;
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          throw accountNotFoundError();
        }
        throw error;
      }
      await tx.$queryRaw`
        SELECT 1 FROM "user_content"."jobs_user_settings"
        WHERE auth0_user_id = ${userId}
        FOR UPDATE
      `;
      return fn(tx);
    });
  }

  /**
   * The user's active match run: `queued` or `running` with a lease that has
   * not expired (newest first). A run whose lease expired is left to
   * recovery and does not count. Pass the transaction client of
   * {@link withBilledOperationLock} when checking under the lock.
   */
  async activeMatchRun(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date = new Date(),
  ): Promise<JobMatchRun | null> {
    return tx.jobMatchRun.findFirst({
      where: {
        auth0_user_id: userId,
        status: { in: [...ACTIVE_RUN_STATUSES] },
        lease_expires_at: { gte: now },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  /**
   * Whether a billed suggestion is in flight: `suggest_started_at` is set
   * and less than {@link SUGGEST_LOCK_MS} old. A missing row has none.
   */
  suggestionInFlight(
    row: Pick<JobsUserSettings, 'suggest_started_at'> | null,
    now: Date = new Date(),
  ): boolean {
    const startedAt = row?.suggest_started_at;
    return (
      startedAt instanceof Date &&
      now.getTime() - startedAt.getTime() < SUGGEST_LOCK_MS
    );
  }
}

/** A raw query rejected by a foreign key (Postgres `23503`). */
function isForeignKeyViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2010' &&
    error.meta?.code === '23503'
  );
}

/** Whether a section payload has at least one non-blank top-level string. */
function hasNonEmptyString(data: Prisma.JsonValue): boolean {
  if (!isJsonObject(data)) {
    return false;
  }
  return Object.values(data).some(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
}
