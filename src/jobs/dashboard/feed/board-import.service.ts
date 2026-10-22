import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import {
  accountNotFoundError,
  searchInProgressError,
} from '../../dto/jobs-http-errors';
import type { SearchClient } from '../../interfaces/job-provider.interface';
import type { JobBoardFeedQueryDto } from '../../public/dto/job-board-query.dto';
import { JobBoardFeedService } from '../../public/job-board-feed.service';
import { ACTIVE_RUN_STATUSES } from '../runs/dto/runs.dto';
import { RUN_WRITE_TX_TIMEOUT_MS } from '../runs/run-lease';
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
 * Brings the public board's jobs into a user's inbox as their newest
 * search, so a user who has not searched yet, or who comes from the board,
 * sees the jobs the board shows.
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
   * the user's newest search: a `completed` search run with the request's
   * words, Location and filters, its jobs recorded as a search run records
   * them (`RunResultsWriter.recordSearchResults`: a posting new to the
   * inbox gets a row found now; one already in it keeps its marks and
   * score; every one gets the run and its place). So view `all` shows the
   * jobs the user was looking at on the board. No call beyond the board's
   * own search, no model call, no charge.
   *
   * The latest jobs that show nothing record no run: a user who never
   * searched keeps the "Start a search" page. A search with words or a
   * Location always records one, so view `all` shows what it found, even
   * nothing.
   *
   * The run is dated when the request came in (`created_at`), so a search
   * started while the board was read is the newer one and keeps view
   * `all`. A search still queued or running when the jobs are written
   * refuses the import (409 `SEARCH_IN_PROGRESS`): it is either that newer
   * search or one the import would hide, and when it ends it records the
   * jobs both found under its own run.
   *
   * A job the board merged from several sites' postings follows the rule of
   * a search run (`RunResultsWriter.chooseCopies`): it is recorded under the
   * copy the user already has, so that row stays as it is and no second row
   * is added, and left out when the user hid any of its copies. So a job
   * applied to on one site never comes back in All under another the board
   * read with it (a copy the board does not read, such as one from a source
   * outside the board, is not known here).
   *
   * One transaction records the run and the rows and caps the inbox
   * (`RunResultsWriter.pruneFeed`, as a search run does: the recorded rows
   * are the newest, so they stay). A posting deleted since the board read
   * it (a closed board posting the board index pruned) is skipped.
   *
   * @param client - The user, for the job sites that need the end user
   * @returns `added`: the postings new to the inbox
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   * @throws 404 `ACCOUNT_NOT_FOUND` when the user has no account row
   * @throws 409 `SEARCH_IN_PROGRESS` while a search of the user runs
   */
  async importBoard(
    userId: string,
    request: BoardImportRequestDto,
    client?: SearchClient,
  ): Promise<BoardImportResponseDto> {
    const requestedAt = new Date();
    const { ids: shown, copies } = await this.board.orderedIds(
      toBoardImportQuery(request),
      client,
      BOARD_IMPORT_MAX,
    );
    const { q, where, ...filters } = request;
    const queries = q ?? [];
    const locations = where ?? [];
    const added = await this.prisma.$transaction(
      async (tx) => {
        const account = await tx.appUser.count({
          where: { auth0_user_id: userId },
        });
        if (account === 0) {
          throw accountNotFoundError();
        }
        if (
          shown.length === 0 &&
          queries.length === 0 &&
          locations.length === 0
        ) {
          return 0;
        }
        const active = await tx.jobSearchRun.findFirst({
          where: {
            auth0_user_id: userId,
            status: { in: [...ACTIVE_RUN_STATUSES] },
          },
          select: { id: true },
        });
        if (active) {
          throw searchInProgressError(active.id);
        }
        const runId = randomUUID();
        const now = new Date();
        const count = await this.writer.recordSearchResults(
          tx,
          userId,
          runId,
          shown,
          now,
          copies,
        );
        await tx.jobSearchRun.create({
          data: {
            id: runId,
            auth0_user_id: userId,
            status: 'completed',
            queries,
            filters: { ...filters },
            locations,
            postings_found: shown.length,
            new_postings: count,
            created_at: requestedAt,
            started_at: now,
            finished_at: now,
          },
        });
        if (count > 0) {
          await this.writer.pruneFeed(tx, userId);
        }
        return count;
      },
      { timeout: RUN_WRITE_TX_TIMEOUT_MS },
    );
    return { added };
  }
}
