import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { accountNotFoundError } from '../../dto/jobs-http-errors';
import type { SearchClient } from '../../interfaces/job-provider.interface';
import type { JobBoardFeedQueryDto } from '../../public/dto/job-board-query.dto';
import { JobBoardFeedService } from '../../public/job-board-feed.service';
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
   * @param client - The user, for the job sites that need the end user
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   * @throws 404 `ACCOUNT_NOT_FOUND` when the user has no account row
   */
  async importBoard(
    userId: string,
    request: BoardImportRequestDto,
    client?: SearchClient,
  ): Promise<BoardImportResponseDto> {
    const ids = await this.board.orderedIds(
      toBoardImportQuery(request),
      client,
      BOARD_IMPORT_MAX,
    );
    if (ids.length === 0) {
      return { added: 0 };
    }
    const now = new Date();
    try {
      const { count } = await this.prisma.userJobState.createMany({
        data: ids.map((postingId, rank) => ({
          auth0_user_id: userId,
          posting_id: postingId,
          first_found_at: now,
          last_found_at: now,
          relevance_rank: rank,
        })),
        skipDuplicates: true,
      });
      return { added: count };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003' &&
        (await this.prisma.appUser.count({
          where: { auth0_user_id: userId },
        })) === 0
      ) {
        throw accountNotFoundError();
      }
      throw error;
    }
  }
}
