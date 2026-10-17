import { Inject, Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { JobProviderError } from '../../errors/job-errors';
import {
  ASHBY_SOURCE,
  AshbyJob,
  ashbyJobListing,
} from '../../providers/ats/ashby.mapping';
import {
  BOARD_INDEX_CLIENTS,
  type BoardHttpClient,
  type BoardIndexClients,
  type RequestUsage,
} from './board-index-clients';
import {
  type BoardJobInput,
  type BoardRead,
  type BoardReader,
  type BoardRef,
  missingBoard,
} from './board-reader';

/**
 * Ashby boards for the board index: every listed job of a board, text and
 * compensation included
 * (`GET /posting-api/job-board/{name}?includeCompensation=true`); jobs
 * with `isListed: false` are not public and count as not listed. Mapped
 * as live search maps them ({@link ashbyJobListing}); Ashby jobs name no
 * company, so the board's name is used at search time.
 */
@Injectable()
export class AshbyReader implements BoardReader {
  readonly site = 'ashby';
  readonly usage: RequestUsage;
  private readonly logger = new LoggerService(AshbyReader.name);
  private readonly http: BoardHttpClient;

  constructor(@Inject(BOARD_INDEX_CLIENTS) clients: BoardIndexClients) {
    this.http = clients.ashby;
    this.usage = clients.usage.ashby;
  }

  /**
   * Reads every listed job of `board`.
   *
   * @throws JobProviderError when the request fails, or
   *   (`invalid_response`) when `jobs` is not an array or none of its
   *   listed jobs can be read
   */
  async readBoard(
    board: BoardRef,
    _stored: unknown,
    signal?: AbortSignal,
  ): Promise<BoardRead> {
    let response: { jobs?: unknown };
    try {
      response = await this.http.get<{ jobs?: unknown }>(
        `/posting-api/job-board/${encodeURIComponent(board.slug)}`,
        { includeCompensation: 'true' },
        { signal },
      );
    } catch (error) {
      if (
        error instanceof JobProviderError &&
        error.status === 404 &&
        !signal?.aborted
      ) {
        return missingBoard();
      }
      throw error;
    }
    const raw = response?.jobs;
    if (!Array.isArray(raw)) {
      throw new JobProviderError(
        ASHBY_SOURCE,
        'invalid_response',
        `Ashby board "${board.slug}" returned unexpected response structure`,
      );
    }
    const jobs: BoardJobInput[] = [];
    let listed = 0;
    for (const job of raw as unknown[]) {
      if (
        job &&
        typeof job === 'object' &&
        (job as AshbyJob).isListed === false
      ) {
        continue;
      }
      listed += 1;
      const listing =
        job && typeof job === 'object'
          ? ashbyJobListing(job as AshbyJob, '')
          : null;
      if (listing) {
        jobs.push({
          listing,
          description: listing.description,
          sourceUpdatedAt: null,
          officeNames: [],
        });
      } else {
        this.logger.debug(
          `Ashby job without an id, a title or a URL skipped on board "${board.slug}"`,
        );
      }
    }
    if (listed > 0 && jobs.length === 0) {
      throw new JobProviderError(
        ASHBY_SOURCE,
        'invalid_response',
        `Ashby board "${board.slug}": none of its ${listed} listed jobs could be read`,
      );
    }
    return {
      status: 'ok',
      listedIds: jobs.map((job) => job.listing.id),
      jobs,
    };
  }
}
