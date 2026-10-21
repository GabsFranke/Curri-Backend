import {
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Result, success, failure } from '../common/types/result.type';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { CvService } from './cv.service';
import {
  BulkCvActionDto,
  BulkCvActionResultDto,
  CV_MAX_TAGS,
  CvBulkAction,
  CvBulkFailureReason,
} from './dto/cv.dto';

/** CVs a bulk delete deletes at once. */
export const CV_BULK_DELETE_CONCURRENCY = 5;

/**
 * `POST /cvs/bulk`: one action on several of the caller's CVs, answered per
 * CV. Ids that are not the caller's fail as `not_found`, exactly like
 * missing ones, and so do CVs deleted while the request runs. Delete goes
 * through {@link CvService.deleteCv}, so storage cleanup is that of a
 * single delete (the CV's applications stay, without a CV). Every other
 * action is one raw UPDATE that leaves `updated_at` alone: organizing CVs
 * does not move them in a list sorted by it.
 */
@Injectable()
export class CvBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Checks ownership with one query, applies the action to the owned ids
   * and answers both lists in request order. A no-op (archiving an
   * archived CV, adding a tag it has) succeeds. Fails as a whole only when
   * the ownership query fails.
   */
  async applyBulkAction(
    auth0_user_id: string,
    dto: BulkCvActionDto,
  ): Promise<Result<BulkCvActionResultDto, HttpException>> {
    this.logger.log(
      `Bulk ${dto.action} of ${dto.ids.length} CV(s) for user ${auth0_user_id}`,
    );
    let ownedIds: Set<string>;
    try {
      const owned = await this.prisma.cvMetadata.findMany({
        where: { id: { in: dto.ids }, auth0_user_id },
        select: { id: true },
      });
      ownedIds = new Set(owned.map((cv) => cv.id));
    } catch (error) {
      this.logger.error(
        `Error reading CVs for bulk ${dto.action} for user ${auth0_user_id}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          'Could not apply the action to the CVs.',
        ),
      );
    }

    const owned = dto.ids.filter((id) => ownedIds.has(id));
    const reasons =
      owned.length === 0
        ? new Map<string, CvBulkFailureReason>()
        : dto.action === 'delete'
          ? await this.deleteAll(auth0_user_id, owned)
          : await this.updateAll(
              auth0_user_id,
              dto.action,
              owned,
              dto.tags ?? [],
            );
    for (const id of dto.ids) {
      if (!ownedIds.has(id)) {
        reasons.set(id, 'not_found');
      }
    }

    const result: BulkCvActionResultDto = {
      succeeded: dto.ids.filter((id) => !reasons.has(id)),
      failed: dto.ids.flatMap((id) => {
        const reason = reasons.get(id);
        return reason ? [{ id, reason }] : [];
      }),
    };
    this.logger.log(
      `Bulk ${dto.action}: ${result.succeeded.length} succeeded, ${result.failed.length} failed`,
    );
    return success(result);
  }

  /**
   * Deletes each CV with {@link CvService.deleteCv},
   * {@link CV_BULK_DELETE_CONCURRENCY} at a time. It answers a Result and
   * never throws: a NotFoundException (deleted meanwhile) fails the CV as
   * `not_found`, any other failure as `error`.
   */
  private async deleteAll(
    auth0_user_id: string,
    ids: string[],
  ): Promise<Map<string, CvBulkFailureReason>> {
    const reasons = new Map<string, CvBulkFailureReason>();
    let next = 0;
    const runners = Array.from(
      { length: Math.min(CV_BULK_DELETE_CONCURRENCY, ids.length) },
      async () => {
        while (next < ids.length) {
          const id = ids[next++];
          const deleted = await this.cvService.deleteCv(auth0_user_id, id);
          if (!deleted.success) {
            reasons.set(
              id,
              deleted.error instanceof NotFoundException
                ? 'not_found'
                : 'error',
            );
          }
        }
      },
    );
    await Promise.all(runners);
    return reasons;
  }

  /**
   * Applies a non-delete action to the owned `ids` in one statement, which
   * also checks the owner. Archive keeps the status it replaces in
   * `status_before_archive` and restore puts it back (DRAFT when there is
   * none), as {@link CvService.updateCvStatus} does. The no-op cases are
   * decided in SET, so the statement returns every CV it found: one it
   * does not return was deleted after the ownership query and fails as
   * `not_found`. A failed statement fails every CV as `error`.
   */
  private async updateAll(
    auth0_user_id: string,
    action: Exclude<CvBulkAction, 'delete'>,
    ids: string[],
    tags: string[],
  ): Promise<Map<string, CvBulkFailureReason>> {
    const reasons = new Map<string, CvBulkFailureReason>();
    let written: Array<{ id: string; has_tags?: boolean }>;
    try {
      switch (action) {
        case 'archive':
          written = await this.prisma.$queryRaw`
            UPDATE "user_content"."cv_metadata"
            SET status_before_archive = CASE WHEN status = 'ARCHIVED'
                  THEN status_before_archive ELSE status END,
                status = 'ARCHIVED'
            WHERE id = ANY(${ids}::text[]) AND auth0_user_id = ${auth0_user_id}
            RETURNING id
          `;
          break;
        case 'restore':
          written = await this.prisma.$queryRaw`
            UPDATE "user_content"."cv_metadata"
            SET status = CASE WHEN status = 'ARCHIVED'
                  THEN COALESCE(status_before_archive, 'DRAFT') ELSE status END,
                status_before_archive = CASE WHEN status = 'ARCHIVED'
                  THEN NULL ELSE status_before_archive END
            WHERE id = ANY(${ids}::text[]) AND auth0_user_id = ${auth0_user_id}
            RETURNING id
          `;
          break;
        case 'favorite':
        case 'unfavorite':
          written = await this.prisma.$queryRaw`
            UPDATE "user_content"."cv_metadata"
            SET is_favorite = ${action === 'favorite'}
            WHERE id = ANY(${ids}::text[]) AND auth0_user_id = ${auth0_user_id}
            RETURNING id
          `;
          break;
        case 'add_tags': {
          // New tags go after the CV's own, in request order. A CV whose
          // tags would pass CV_MAX_TAGS keeps them and returns has_tags
          // false (`tag_limit`); one with nothing new to add is a no-op,
          // even above the cap (PATCH /cvs/:id sets tags without one).
          const added = [...new Set(tags)];
          written = await this.prisma.$queryRaw`
            UPDATE "user_content"."cv_metadata" AS c
            SET tags = CASE
              WHEN cardinality(COALESCE(c.tags, '{}')) + (
                SELECT count(*) FROM unnest(${added}::text[]) AS n(t)
                WHERE n.t <> ALL (COALESCE(c.tags, '{}'))
              ) <= GREATEST(cardinality(COALESCE(c.tags, '{}')), ${CV_MAX_TAGS})
              THEN COALESCE(c.tags, '{}') || ARRAY(
                SELECT n.t FROM unnest(${added}::text[]) WITH ORDINALITY AS n(t, i)
                WHERE n.t <> ALL (COALESCE(c.tags, '{}'))
                ORDER BY n.i
              )
              ELSE c.tags
            END
            WHERE c.id = ANY(${ids}::text[]) AND c.auth0_user_id = ${auth0_user_id}
            RETURNING c.id, COALESCE(c.tags, '{}') @> ${added}::text[] AS has_tags
          `;
          break;
        }
        case 'remove_tags':
          written = await this.prisma.$queryRaw`
            UPDATE "user_content"."cv_metadata" AS c
            SET tags = CASE WHEN c.tags && ${tags}::text[] THEN ARRAY(
                SELECT n.t FROM unnest(c.tags) WITH ORDINALITY AS n(t, i)
                WHERE n.t <> ALL (${tags}::text[])
                ORDER BY n.i
              ) ELSE c.tags END
            WHERE c.id = ANY(${ids}::text[]) AND c.auth0_user_id = ${auth0_user_id}
            RETURNING c.id
          `;
          break;
      }
    } catch (error) {
      this.logger.error(
        `Error applying bulk ${action} to ${ids.length} CV(s) for user ${auth0_user_id}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      for (const id of ids) {
        reasons.set(id, 'error');
      }
      return reasons;
    }

    const found = new Map(written.map((row) => [row.id, row]));
    for (const id of ids) {
      const row = found.get(id);
      if (!row) {
        reasons.set(id, 'not_found');
      } else if (row.has_tags === false) {
        reasons.set(id, 'tag_limit');
      }
    }
    return reasons;
  }
}
