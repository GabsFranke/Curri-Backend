import { Injectable } from '@nestjs/common';
import {
  JobsUserSettings,
  Prisma,
  ProfileItemStatus,
  SectionType,
} from '@prisma/client';
import { rawQuerySqlState } from '../../database/prisma-errors';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { accountNotFoundError } from '../dto/jobs-http-errors';
import { FREE_SCORES, SUGGEST_LOCK_MS } from './core/jobs-dashboard.constants';
import { isJsonObject } from './json-object.util';
import {
  ACTIVE_RUN_STATUSES,
  TERMINAL_MATCH_RUN_STATUSES,
} from './runs/dto/runs.dto';

/**
 * `AppUser.preferences` key caching the AI query build:
 * `{ queries, reasons, fingerprint, builtAt }`, for the profile of
 * `fingerprint`.
 */
export const INITIAL_QUERIES_PREFERENCE = 'jobs_initial_queries';

/** Preference keys this service may write. */
export type JobsPreferenceKey = typeof INITIAL_QUERIES_PREFERENCE;

/**
 * Timeout of a billed operation's transaction
 * ({@link JobsUserStateService.withBilledOperationLock}), the wait for the
 * user's lock included: 30 s, as the run result writes
 * (`RUN_WRITE_TX_TIMEOUT_MS`), above Prisma's 5 s default. A caller waits
 * for the lock inside its own transaction, so with the default a caller
 * queued behind a slow holder could fail without ever running.
 */
export const BILLED_OPERATION_TX_TIMEOUT_MS = 30_000;

/**
 * How long a billed operation waits for a pool connection to start its
 * transaction: 10 s, the pool's default `pool_timeout`, so it waits as
 * long as any other query of the pool, above Prisma's 2 s default.
 */
export const BILLED_OPERATION_TX_MAX_WAIT_MS = 10_000;

/**
 * Single-item sections that exist with empty fields until the user fills
 * them in, so an ACTIVE row alone does not mean the section is filled.
 */
const CONTENT_CHECKED_SECTIONS = new Set<SectionType>([
  SectionType.ABOUT_ME,
  SectionType.SKILLS_SUMMARY,
]);

/**
 * Per-user Jobs For You state: the free scores, preference entries (the
 * cached query build), profile completeness and the per-user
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

  /**
   * How many of the {@link FREE_SCORES} free scores the user has left
   * (none used without a row). Pass the transaction client of
   * {@link withBilledOperationLock} when deciding under the lock.
   */
  async freeScoresLeft(
    userId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    const row = await client.jobsFreeMatchClaim.findUnique({
      where: { auth0_user_id: userId },
      select: { jobs_used: true },
    });
    return Math.max(0, FREE_SCORES - (row?.jobs_used ?? 0));
  }

  /**
   * Takes `count` free scores inside the caller's transaction, all or none:
   * one `INSERT ... ON CONFLICT DO UPDATE` adds them to `jobs_used` only
   * while the total stays within {@link FREE_SCORES} (a missing row is
   * created), so whatever runs concurrently, more than are left are never
   * taken, and the statement never raises on a conflict. Callers decide
   * `count` from {@link freeScoresLeft} read under the billed-operation
   * lock, where every take of the user happens. The take commits or rolls
   * back with the transaction.
   *
   * @returns whether they were taken
   */
  async takeFreeScoresTx(
    tx: Prisma.TransactionClient,
    userId: string,
    count: number,
  ): Promise<boolean> {
    if (!Number.isInteger(count) || count <= 0 || count > FREE_SCORES) {
      return false;
    }
    const taken = await tx.$queryRaw<Array<{ jobs_used: number }>>`
      INSERT INTO "user_content"."jobs_free_match_claims" (auth0_user_id, claimed_at, jobs_used)
      VALUES (${userId}, CURRENT_TIMESTAMP, ${count})
      ON CONFLICT (auth0_user_id) DO UPDATE
        SET jobs_used = "jobs_free_match_claims".jobs_used + EXCLUDED.jobs_used
        WHERE "jobs_free_match_claims".jobs_used + EXCLUDED.jobs_used <= ${FREE_SCORES}
      RETURNING jobs_used
    `;
    return taken.length === 1;
  }

  /**
   * Gives `count` free scores back (the jobs a free run did not score),
   * never below none used; a user without a row has none to give back.
   */
  async giveBackFreeScores(
    client: Prisma.TransactionClient,
    userId: string,
    count: number,
  ): Promise<void> {
    if (count <= 0) {
      return;
    }
    await client.$executeRaw`
      UPDATE "user_content"."jobs_free_match_claims"
      SET jobs_used = GREATEST(0, jobs_used - ${count})
      WHERE auth0_user_id = ${userId}
    `;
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
   * Runs `fn` while holding the user's billed-operation lock, so the billed
   * operations of one user (match run enqueues and card clicks, query
   * suggestions, draft and scoring settings writes) are serialized across
   * instances.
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
   * example a `P2002`) cannot run another statement, so:
   * - inside `fn`, read what could conflict first (see {@link activeRuns})
   *   and decide from that read, or use `ON CONFLICT` (see
   *   {@link takeFreeScoresTx});
   * - handle a `P2002` only around this call, with a fresh query outside the
   *   transaction.
   *
   * The transaction ends after {@link BILLED_OPERATION_TX_TIMEOUT_MS} and
   * waits {@link BILLED_OPERATION_TX_MAX_WAIT_MS} at most to start. Keep
   * heavy reads out of `fn` (read before the lock, check again under it,
   * as auto-score does): every billed operation of the user waits on it.
   */
  async withBilledOperationLock<T>(
    userId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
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
      },
      {
        timeout: BILLED_OPERATION_TX_TIMEOUT_MS,
        maxWait: BILLED_OPERATION_TX_MAX_WAIT_MS,
      },
    );
  }

  /**
   * Every `queued` or `running` match run of the user, by lane, then in
   * queue order (the `(auth0_user_id, status, lane, queue_seq)` index).
   * No run is filtered out by its lease (a queued run holds none): a
   * running run whose worker died stays until recovery. Pass the
   * transaction client of {@link withBilledOperationLock} when deciding
   * under the lock.
   */
  async activeRuns(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<ActiveMatchRun[]> {
    return tx.jobMatchRun.findMany({
      where: {
        auth0_user_id: userId,
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      orderBy: [{ lane: 'asc' }, { queue_seq: 'asc' }],
      select: ACTIVE_RUN_SELECT,
    });
  }

  /**
   * What the user's paid match runs hold on the balance (estimated cents):
   * the estimates of `active` (the active runs that count here), plus those
   * of paid runs that ended but are not charged yet. A run that fails
   * (`INTERNAL`, `INTERRUPTED`) or is cancelled turns terminal before its
   * charge, and a failed charge is retried by recovery, so until then its
   * usage has not left the balance.
   */
  async heldCents(
    tx: Prisma.TransactionClient,
    userId: string,
    active: ReadonlyArray<
      Pick<ActiveMatchRun, 'free' | 'estimated_cost_cents'>
    >,
  ): Promise<number> {
    const uncharged = await tx.jobMatchRun.findMany({
      where: {
        auth0_user_id: userId,
        free: false,
        charged_at: null,
        status: { in: [...TERMINAL_MATCH_RUN_STATUSES] },
      },
      select: { free: true, estimated_cost_cents: true },
    });
    return reservedCents([...active, ...uncharged]);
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

/** The columns of an active match run the queue decides on. */
const ACTIVE_RUN_SELECT = {
  id: true,
  status: true,
  origin: true,
  lane: true,
  free: true,
  posting_ids: true,
  skipped: true,
  estimated_cost_cents: true,
  total: true,
  queue_seq: true,
  search_run_id: true,
  started_at: true,
  created_at: true,
} satisfies Prisma.JobMatchRunSelect;

/** A queued or running match run (see {@link JobsUserStateService.activeRuns}). */
export type ActiveMatchRun = Prisma.JobMatchRunGetPayload<{
  select: typeof ACTIVE_RUN_SELECT;
}>;

/** The posting ids of a run's stored `skipped` JSON. */
export function skippedPostingIds(value: Prisma.JsonValue): Set<string> {
  const ids = new Set<string>();
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isJsonObject(item) && typeof item.postingId === 'string') {
        ids.add(item.postingId);
      }
    }
  }
  return ids;
}

/**
 * The postings an active run still has to score: all of a queued run's,
 * and those of a running run that it has not skipped. The pending sets of
 * one user's active runs are pairwise disjoint (every enqueue subtracts
 * them under the billed-operation lock).
 */
export function pendingPostingIds(
  run: Pick<ActiveMatchRun, 'status' | 'posting_ids' | 'skipped'>,
): string[] {
  if (run.status !== 'running') {
    return [...run.posting_ids];
  }
  const skipped = skippedPostingIds(run.skipped);
  return run.posting_ids.filter((id) => !skipped.has(id));
}

/**
 * Whether a running run has already scored a posting: its score is not
 * older than the run's `started_at` (scores are written job by job). Such a
 * posting is still in the run's `posting_ids` and not skipped, so
 * {@link pendingPostingIds} lists it, but the run has nothing left to do
 * for it.
 */
export function scoredByRun(
  run: Pick<ActiveMatchRun, 'status' | 'started_at'>,
  matchScoredAt: Date | null,
): boolean {
  return (
    run.status === 'running' &&
    run.started_at !== null &&
    matchScoredAt !== null &&
    matchScoredAt.getTime() >= run.started_at.getTime()
  );
}

/**
 * Every pending posting of `runs`, mapped to the run that holds it. A
 * posting two runs list (one a running run already scored, then queued
 * again on its own) maps to the later run: `activeRuns` orders by lane,
 * then queue position.
 */
export function pendingPostings<
  T extends Pick<ActiveMatchRun, 'status' | 'posting_ids' | 'skipped'>,
>(runs: readonly T[]): Map<string, T> {
  const pending = new Map<string, T>();
  for (const run of runs) {
    for (const postingId of pendingPostingIds(run)) {
      pending.set(postingId, run);
    }
  }
  return pending;
}

/**
 * The balance reserved by active paid runs: the sum of their
 * `estimated_cost_cents` (a run is charged only when it ends, so a running
 * run's full estimate is still reserved).
 */
export function reservedCents(
  runs: ReadonlyArray<Pick<ActiveMatchRun, 'free' | 'estimated_cost_cents'>>,
): number {
  return runs
    .reduce(
      (total, run) =>
        run.free || run.estimated_cost_cents === null
          ? total
          : total.plus(run.estimated_cost_cents),
      new Prisma.Decimal(0),
    )
    .toDecimalPlaces(4)
    .toNumber();
}

/** A raw query rejected by a foreign key (Postgres `23503`). */
function isForeignKeyViolation(error: unknown): boolean {
  return rawQuerySqlState(error) === '23503';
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
