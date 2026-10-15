import { Inject, Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { JobProviderError } from '../../errors/job-errors';
import {
  LEVER_SOURCE,
  LeverPosting,
  leverPostingListing,
} from '../../providers/ats/lever.mapping';
import { LEVER_EU_PREFIX } from '../../providers/ats/lever.provider';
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
 * Lever boards for the board index: every posting of a company, text
 * included (`GET /v0/postings/{company}?mode=json`), on `api.eu.lever.co`
 * for an `eu:<slug>` board, each host with its own spacing. Mapped as live
 * search maps them ({@link leverPostingListing}); Lever postings name no
 * company, so the board's name is used at search time.
 */
@Injectable()
export class LeverReader implements BoardReader {
  readonly site = 'lever';
  readonly usage: RequestUsage;
  private readonly logger = new LoggerService(LeverReader.name);
  private readonly http: BoardHttpClient;
  private readonly euHttp: BoardHttpClient;

  constructor(@Inject(BOARD_INDEX_CLIENTS) clients: BoardIndexClients) {
    this.http = clients.lever;
    this.euHttp = clients.leverEu;
    this.usage = clients.usage.lever;
  }

  /**
   * Reads every posting of `board`.
   *
   * @throws JobProviderError when the request fails, or
   *   (`invalid_response`) when the answer is not an array or none of its
   *   postings can be read
   */
  async readBoard(
    board: BoardRef,
    _stored: unknown,
    signal?: AbortSignal,
  ): Promise<BoardRead> {
    const eu = board.slug.toLowerCase().startsWith(LEVER_EU_PREFIX);
    const slug = eu
      ? board.slug.slice(LEVER_EU_PREFIX.length).trim()
      : board.slug;
    let postings: unknown;
    try {
      postings = await (eu ? this.euHttp : this.http).get<unknown>(
        `/v0/postings/${encodeURIComponent(slug)}`,
        { mode: 'json' },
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
    if (!Array.isArray(postings)) {
      throw new JobProviderError(
        LEVER_SOURCE,
        'invalid_response',
        `Lever company "${board.slug}" returned unexpected response structure`,
      );
    }
    const jobs: BoardJobInput[] = [];
    for (const posting of postings as unknown[]) {
      const listing =
        posting && typeof posting === 'object'
          ? leverPostingListing(posting as LeverPosting, '')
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
          `Lever posting without an id, a title or a URL skipped on board "${board.slug}"`,
        );
      }
    }
    if (postings.length > 0 && jobs.length === 0) {
      throw new JobProviderError(
        LEVER_SOURCE,
        'invalid_response',
        `Lever company "${board.slug}": none of its ${postings.length} postings could be read`,
      );
    }
    return {
      status: 'ok',
      listedIds: jobs.map((job) => job.listing.id),
      jobs,
    };
  }
}
