import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { cvSeniority } from './cv-seniority.util';

/** CVs classified per batch. */
export const CV_SENIORITY_BACKFILL_BATCH_SIZE = 500;

/** A CV the backfill classifies ({@link unclassifiedCvsQuery}). */
interface UnclassifiedRow {
  id: string;
  job_title: string;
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
 * Fills `seniority` of the CVs stored before the column existed, from their
 * job title ({@link cvSeniority}). Every write of a job title sets it, so a
 * null seniority next to a title means "not classified yet".
 *
 * Runs once on application bootstrap, in the background: startup does not
 * wait for it and a failure is only logged. Skipped when
 * `NODE_ENV === 'test'` or `CV_SENIORITY_BACKFILL_DISABLED === 'true'`.
 */
@Injectable()
export class CvSeniorityBackfillService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  onApplicationBootstrap(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.CV_SENIORITY_BACKFILL_DISABLED === 'true'
    ) {
      return;
    }
    void this.backfill();
  }

  /**
   * Classifies every unclassified CV, {@link CV_SENIORITY_BACKFILL_BATCH_SIZE}
   * at a time paged by id ({@link unclassifiedCvsQuery}; classify; one
   * UPDATE per batch), until a batch comes back short. A CV whose seniority
   * or job title a write changed in the meantime is left as that write made
   * it. `updated_at` is not touched, so no CV moves in a list sorted by it.
   * Logs the count, or the failure instead of throwing.
   *
   * @returns How many CVs were classified, or `null` when it failed
   */
  async backfill(): Promise<number | null> {
    let classified = 0;
    let after = '';
    try {
      for (;;) {
        const rows = await this.prisma.$queryRaw<UnclassifiedRow[]>(
          unclassifiedCvsQuery(after, CV_SENIORITY_BACKFILL_BATCH_SIZE),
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
        if (rows.length < CV_SENIORITY_BACKFILL_BATCH_SIZE) {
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
}
