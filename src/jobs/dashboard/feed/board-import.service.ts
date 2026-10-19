import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { accountNotFoundError } from '../../dto/jobs-http-errors';
import type { SearchClient } from '../../interfaces/job-provider.interface';
import type { JobBoardFeedQueryDto } from '../../public/dto/job-board-query.dto';
import { JobBoardFeedService } from '../../public/job-board-feed.service';
import { RunResultsWriter } from '../runs/run-results.writer';
import type {
  BoardImportRequestDto,
  BoardImportResponseDto,
} from './dto/board-import.dto';

/** Most board jobs one import brings into the inbox. */
export const BOARD_IMPORT_MAX = 200;

/**
 * The board query of an import request: its filters, its words and
 * Location when it has any, sorted `relevance` (the order the job sites
 * found a search's jobs in) with words, else `found`.
 */
export function toBoardImportQuery(
  request: BoardImportRequestDto,
): JobBoardFeedQueryDto {
  const query: JobBoardFeedQueryDto = { ...request };
  delete query.q;
  delete query.where;
  const q = request.q?.length ? request.q : undefined;
  return {
    ...query,
    ...(q ? { q } : {}),
    ...(request.where?.length ? { where: request.where } : {}),
    sort: q ? 'relevance' : 'found',
  };
}

/**
 * Brings the public board's jobs into a user's inbox, so a user who has not
 * searched yet, or who comes from the board, sees the jobs the board shows.
 */
@Injectable()
export class BoardImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly board: JobBoardFeedService,
    private readonly writer: RunResultsWriter,
  ) {}

  /**
   * `POST feed/board-import`: the jobs the board shows for `request` (the
   * latest jobs without words, else that search across the public-board
   * sources, waiting as the board does; its filters applied; in its order,
   * {@link toBoardImportQuery}), at most {@link BOARD_IMPORT_MAX}, become
   * rows of the inbox: one per posting not in it yet, found now
   * (`first_found_at = last_found_at`), its place as `relevance_rank`, with
   * no search run. A posting already in the inbox keeps its row as it is
   * (seen, saved, hidden, applied, its score): the insert skips it. No call
   * beyond the board's own search, no model call, no charge.
   *
   * A job the board merged from several sites' postings follows the rule of
   * a search run (`RunResultsWriter.chooseCopies`): it is recorded under the
   * copy the user already has, so that row stays as it is and no second row
   * is added, and left out when the user hid any of its copies. So a job
   * applied to on one site never comes back in All under another the board
   * read with it (a copy the board does not read, such as one from a source
   * outside the board, is not known here).
   *
   * One transaction inserts the rows and caps the inbox
   * (`RunResultsWriter.pruneFeed`, as a search run does: the imported rows
   * are the newest, so they stay). A posting deleted since the board read
   * it (a closed board posting the board index pruned) is skipped: the
   * chosen postings are first locked `FOR KEY SHARE` in id order, which
   * keeps them until the transaction ends, and the ids not found are
   * dropped.
   *
   * @param client - The user, for the job sites that need the end user
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   * @throws 404 `ACCOUNT_NOT_FOUND` when the user has no account row
   */
  async importBoard(
    userId: string,
    request: BoardImportRequestDto,
    client?: SearchClient,
  ): Promise<BoardImportResponseDto> {
    const { ids: shown, copies } = await this.board.orderedIds(
      toBoardImportQuery(request),
      client,
      BOARD_IMPORT_MAX,
    );
    const added = await this.prisma.$transaction(async (tx) => {
      const account = await tx.appUser.count({
        where: { auth0_user_id: userId },
      });
      if (account === 0) {
        throw accountNotFoundError();
      }
      const ids = await this.writer.chooseCopies(tx, userId, shown, copies);
      if (ids.length === 0) {
        return 0;
      }
      const stored = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "user_content"."job_postings"
        WHERE id = ANY(${ids}::text[])
        ORDER BY id
        FOR KEY SHARE
      `;
      const present = new Set(stored.map((row) => row.id));
      const now = new Date();
      const { count } = await tx.userJobState.createMany({
        data: ids.flatMap((postingId, rank) =>
          present.has(postingId)
            ? [
                {
                  auth0_user_id: userId,
                  posting_id: postingId,
                  first_found_at: now,
                  last_found_at: now,
                  relevance_rank: rank,
                },
              ]
            : [],
        ),
        skipDuplicates: true,
      });
      if (count > 0) {
        await this.writer.pruneFeed(tx, userId);
      }
      return count;
    });
    return { added };
  }
}
