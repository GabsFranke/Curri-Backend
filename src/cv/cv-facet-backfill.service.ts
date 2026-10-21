import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { contentHashForUser } from '../jobs/dashboard/core/custom-description.util';
import { cleanLine } from '../jobs/dashboard/feed/job-tailor.service';
import { normalizeRoleCategory } from '../jobs/shared/types/job-requirements.types';
import { LoggerService } from '../logger/logger.service';
import { cvSeniority } from './cv-seniority.util';

/** CVs read per batch, by each pass. */
export const CV_FACET_BACKFILL_BATCH_SIZE = 500;

/**
 * Key of the Postgres advisory lock that lets one app instance at a time
 * run the backfill.
 */
export const CV_FACET_BACKFILL_LOCK_KEY = 7_310_520_812;

/** Longest the backfill may hold the transaction of its lock. */
const LOCK_TRANSACTION_TIMEOUT_MS = 10 * 60 * 1000;

/** Longest the lock's transaction waits for a connection (the pool is busy at boot). */
const LOCK_TRANSACTION_MAX_WAIT_MS = 10_000;

/** A CV the seniority pass classifies ({@link unclassifiedCvsQuery}). */
interface UnclassifiedRow {
  id: string;
  job_title: string;
}

/** A CV the role pass looks up ({@link roleCandidatesQuery}). */
interface RoleCandidateRow {
  id: string;
  job_title: string | null;
  company_name: string | null;
}

/** A user job state whose Tailor CV wrote onto a role candidate. */
interface TailorStateRow {
  id: string;
  cv_id: string;
  updated_at: Date;
  custom_description: string | null;
  title: string;
  company: string;
  content_hash: string;
}

/**
 * The next `limit` CVs after `afterId` (in id order) with a job title that
 * is not blank and no seniority yet.
 */
export function unclassifiedCvsQuery(
  afterId: string,
  limit: number,
): Prisma.Sql {
  return Prisma.sql`
    SELECT id, job_title
    FROM "user_content"."cv_metadata"
    WHERE seniority IS NULL AND job_title ~ '[^[:space:]]' AND id > ${afterId}
    ORDER BY id
    LIMIT ${limit}
  `;
}

/**
 * The next `limit` CVs after `afterId` (in id order) with no role that a
 * user job state of their own user names as its tailored CV.
 */
export function roleCandidatesQuery(
  afterId: string,
  limit: number,
): Prisma.Sql {
  return Prisma.sql`
    SELECT c.id, c.job_title, c.company_name
    FROM "user_content"."cv_metadata" AS c
    WHERE c.role_category IS NULL AND c.id > ${afterId}
      AND EXISTS (
        SELECT 1 FROM "user_content"."user_job_states" AS s
        WHERE s.tailored_cv_id = c.id AND s.auth0_user_id = c.auth0_user_id
      )
    ORDER BY c.id
    LIMIT ${limit}
  `;
}

/**
 * The state whose tailor last wrote onto the CV: the one whose posting
 * title and company are the CV's job title and company as a tailor writes
 * them ({@link cleanLine}), else the latest touched, then the lowest id.
 */
function tailorStateOf(
  cv: RoleCandidateRow,
  states: TailorStateRow[],
): TailorStateRow | undefined {
  const wrote = (state: TailorStateRow): number =>
    cleanLine(state.title) === cv.job_title &&
    cleanLine(state.company) === cv.company_name
      ? 1
      : 0;
  return [...states].sort(
    (a, b) =>
      wrote(b) - wrote(a) ||
      b.updated_at.getTime() - a.updated_at.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0];
}

/**
 * Fills the facets of the CVs stored before they existed, with the rules
 * new writes use:
 * - `seniority` from the job title ({@link cvSeniority}). Every write of a
 *   job title sets it, so a null seniority next to a title means "not
 *   classified yet".
 * - `role_category` of a CV a Tailor CV wrote: the cached extraction of its
 *   posting under the key a tailor reads it by ({@link contentHashForUser}),
 *   through {@link normalizeRoleCategory}. No extraction is made.
 *
 * Neither touches `updated_at`, so no CV moves in a list sorted by it.
 * Runs once on application bootstrap, in the background: startup does not
 * wait for it and a failure is only logged. One instance at a time runs
 * it ({@link backfill}). Skipped when `NODE_ENV === 'test'` or
 * `CV_FACET_BACKFILL_DISABLED === 'true'`.
 */
@Injectable()
export class CvFacetBackfillService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  onApplicationBootstrap(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.CV_FACET_BACKFILL_DISABLED === 'true'
    ) {
      return;
    }
    void this.backfill();
  }

  /**
   * The seniority pass, then the role pass, while this instance holds the
   * advisory lock {@link CV_FACET_BACKFILL_LOCK_KEY}: an instance that
   * starts while another runs them skips both. The lock's transaction only
   * holds the lock (on its one connection); the passes commit batch by
   * batch on their own, so when that transaction ends before them (it
   * expired), their work is kept and only a warning is logged. Never throws.
   */
  async backfill(): Promise<void> {
    let passesRan = false;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`
            SELECT pg_try_advisory_xact_lock(${CV_FACET_BACKFILL_LOCK_KEY}::bigint) AS locked
          `;
          if (!locked) {
            this.logger.log(
              'CV facet backfill: skipped, another instance is running it',
            );
            return;
          }
          await this.backfillSeniority();
          await this.backfillRoles();
          passesRan = true;
        },
        {
          maxWait: LOCK_TRANSACTION_MAX_WAIT_MS,
          timeout: LOCK_TRANSACTION_TIMEOUT_MS,
        },
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      if (passesRan) {
        this.logger.warn(
          `CV facet backfill: both passes ran, but the lock's transaction ended before them (${reason})`,
        );
        return;
      }
      this.logger.error(
        `CV facet backfill lock failed: ${reason}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Classifies every unclassified CV, {@link CV_FACET_BACKFILL_BATCH_SIZE}
   * at a time paged by id ({@link unclassifiedCvsQuery}; classify; one
   * UPDATE per batch), until a batch comes back short. A CV whose seniority
   * or job title a write changed in the meantime is left as that write made
   * it. Logs the count, or the failure instead of throwing.
   *
   * @returns How many CVs were classified, or `null` when it failed
   */
  async backfillSeniority(): Promise<number | null> {
    let classified = 0;
    let after = '';
    try {
      for (;;) {
        const rows = await this.prisma.$queryRaw<UnclassifiedRow[]>(
          unclassifiedCvsQuery(after, CV_FACET_BACKFILL_BATCH_SIZE),
        );
        if (rows.length === 0) {
          break;
        }

        // A title of Unicode spaces the query does not see as blank gets no
        // seniority, as on any write of it.
        const values = rows.flatMap((row) => {
          const seniority = cvSeniority(row.job_title);
          return seniority
            ? [{ id: row.id, job_title: row.job_title, seniority }]
            : [];
        });
        if (values.length > 0) {
          classified += await this.prisma.$executeRaw`
            UPDATE "user_content"."cv_metadata" AS c
            SET seniority = d.seniority
            FROM jsonb_to_recordset(${JSON.stringify(values)}::jsonb)
              AS d(id text, job_title text, seniority text)
            WHERE c.id = d.id
              AND c.seniority IS NULL
              AND c.job_title = d.job_title
          `;
        }
        after = rows[rows.length - 1].id;
        if (rows.length < CV_FACET_BACKFILL_BATCH_SIZE) {
          break;
        }
      }
      this.logger.log(`CV seniority backfill: classified ${classified} CV(s)`);
      return classified;
    } catch (error) {
      this.logger.error(
        `CV seniority backfill failed after ${classified} CV(s): ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  /**
   * Writes the role of every CV without one that a Tailor CV wrote,
   * {@link CV_FACET_BACKFILL_BATCH_SIZE} CVs at a time paged by id
   * ({@link roleCandidatesQuery}): their states of the same user, the one
   * that wrote the CV's job fields ({@link tailorStateOf}), its cached
   * extraction, one UPDATE per batch. A CV whose role, job title or company
   * a write changed in the meantime is left as that write made it. A CV
   * with no extraction, or one naming no role, stays null and is read
   * again on the next start. Logs the count, or the failure instead of
   * throwing.
   *
   * @returns How many CVs got a role, or `null` when it failed
   */
  async backfillRoles(): Promise<number | null> {
    let written = 0;
    let after = '';
    try {
      for (;;) {
        const cvs = await this.prisma.$queryRaw<RoleCandidateRow[]>(
          roleCandidatesQuery(after, CV_FACET_BACKFILL_BATCH_SIZE),
        );
        if (cvs.length === 0) {
          break;
        }

        const states = await this.prisma.$queryRaw<TailorStateRow[]>`
          SELECT s.id, s.tailored_cv_id AS cv_id, s.updated_at,
                 s.custom_description, p.title, p.company, p.content_hash
          FROM "user_content"."user_job_states" AS s
          JOIN "user_content"."cv_metadata" AS c
            ON c.id = s.tailored_cv_id AND c.auth0_user_id = s.auth0_user_id
          JOIN "user_content"."job_postings" AS p ON p.id = s.posting_id
          WHERE s.tailored_cv_id = ANY(${cvs.map((cv) => cv.id)}::text[])
        `;
        const statesByCv = new Map<string, TailorStateRow[]>();
        for (const state of states) {
          statesByCv.set(state.cv_id, [
            ...(statesByCv.get(state.cv_id) ?? []),
            state,
          ]);
        }
        const keyed = cvs.flatMap((cv) => {
          const state = tailorStateOf(cv, statesByCv.get(cv.id) ?? []);
          return state
            ? [
                {
                  cv,
                  hash: contentHashForUser(state, state.custom_description),
                },
              ]
            : [];
        });
        const cached = await this.prisma.jobRequirementsCache.findMany({
          where: { job_hash: { in: [...new Set(keyed.map((k) => k.hash))] } },
          select: { job_hash: true, role_category: true },
        });
        const roles = new Map(
          cached.map((row) => [
            row.job_hash,
            normalizeRoleCategory(row.role_category),
          ]),
        );
        const values = keyed.flatMap(({ cv, hash }) => {
          const role = roles.get(hash);
          return role
            ? [
                {
                  id: cv.id,
                  job_title: cv.job_title,
                  company_name: cv.company_name,
                  role_category: role,
                },
              ]
            : [];
        });
        if (values.length > 0) {
          written += await this.prisma.$executeRaw`
            UPDATE "user_content"."cv_metadata" AS c
            SET role_category = d.role_category
            FROM jsonb_to_recordset(${JSON.stringify(values)}::jsonb)
              AS d(id text, job_title text, company_name text, role_category text)
            WHERE c.id = d.id
              AND c.role_category IS NULL
              AND c.job_title IS NOT DISTINCT FROM d.job_title
              AND c.company_name IS NOT DISTINCT FROM d.company_name
          `;
        }
        after = cvs[cvs.length - 1].id;
        if (cvs.length < CV_FACET_BACKFILL_BATCH_SIZE) {
          break;
        }
      }
      this.logger.log(`CV role backfill: wrote ${written} CV(s)`);
      return written;
    } catch (error) {
      this.logger.error(
        `CV role backfill failed after ${written} CV(s): ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }
}
