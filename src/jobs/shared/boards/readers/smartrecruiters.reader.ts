import { Inject, Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { JobProviderError } from '../../errors/job-errors';
import {
  SMARTRECRUITERS_SOURCE,
  SmartRecruitersPosting,
  smartRecruitersPostingDetail,
  smartRecruitersPostingListing,
} from '../../providers/ats/smartrecruiters.mapping';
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
  type DescriptionTarget,
  type JobDescription,
  missingBoard,
} from './board-reader';

/** Postings per page: the API's largest page. */
export const SMARTRECRUITERS_INDEX_PAGE_SIZE = 100;

/**
 * SmartRecruiters companies for the board index.
 *
 * Every posting of every location type is listed
 * (`GET /v1/companies/{id}/postings`, pages of
 * {@link SMARTRECRUITERS_INDEX_PAGE_SIZE}, newest first, no
 * `releasedAfter` and no `locationType`) until a page is short or the
 * total is reached, each page kept only as slim listings
 * ({@link smartRecruitersPostingListing}: remote, hybrid and on-site). A
 * posting listed twice (offset paging shifts as postings arrive) counts
 * once. The list has no text: each posting's description and page URL
 * come from its detail (`GET /v1/companies/{id}/postings/{postingId}`),
 * read by the refresher's description backlog ({@link readDescription}).
 * An unknown company answers 200 with no postings, like an empty one.
 */
@Injectable()
export class SmartRecruitersReader implements BoardReader {
  readonly site = 'smartrecruiters';
  readonly usage: RequestUsage;
  private readonly logger = new LoggerService(SmartRecruitersReader.name);
  private readonly http: BoardHttpClient;

  constructor(@Inject(BOARD_INDEX_CLIENTS) clients: BoardIndexClients) {
    this.http = clients.smartrecruiters;
    this.usage = clients.usage.smartrecruiters;
  }

  /**
   * Reads every posting of `board`, page by page.
   *
   * @throws JobProviderError when a request fails, or
   *   (`invalid_response`) when a page has no `content` array or none of
   *   the postings can be read
   */
  async readBoard(
    board: BoardRef,
    _stored: unknown,
    signal?: AbortSignal,
  ): Promise<BoardRead> {
    const path = postingsPath(board.slug);
    const jobs = new Map<string, BoardJobInput>();
    let companyName: string | undefined;
    let seen = 0;
    for (let offset = 0; ; offset += SMARTRECRUITERS_INDEX_PAGE_SIZE) {
      let page: { totalFound?: unknown; content?: unknown };
      try {
        page = await this.http.get<{ totalFound?: unknown; content?: unknown }>(
          path,
          {
            limit: String(SMARTRECRUITERS_INDEX_PAGE_SIZE),
            offset: String(offset),
          },
          { signal },
        );
      } catch (error) {
        if (
          offset === 0 &&
          error instanceof JobProviderError &&
          error.status === 404 &&
          !signal?.aborted
        ) {
          return missingBoard();
        }
        throw error;
      }
      const content = page?.content;
      if (!Array.isArray(content)) {
        throw new JobProviderError(
          SMARTRECRUITERS_SOURCE,
          'invalid_response',
          `SmartRecruiters company "${board.slug}" returned unexpected response structure`,
        );
      }
      for (const posting of content as unknown[]) {
        seen += 1;
        const listing =
          posting && typeof posting === 'object'
            ? smartRecruitersPostingListing(
                posting as SmartRecruitersPosting,
                '',
              )
            : null;
        if (!listing) {
          this.logger.debug(
            `SmartRecruiters posting without an id or a name skipped on board "${board.slug}"`,
          );
          continue;
        }
        companyName ||= listing.company || undefined;
        if (!jobs.has(listing.id)) {
          jobs.set(listing.id, {
            listing,
            description: null,
            sourceUpdatedAt: null,
            officeNames: [],
          });
        }
      }
      const total =
        typeof page.totalFound === 'number' ? page.totalFound : undefined;
      if (
        content.length < SMARTRECRUITERS_INDEX_PAGE_SIZE ||
        (total !== undefined && offset + content.length >= total)
      ) {
        break;
      }
    }
    if (seen > 0 && jobs.size === 0) {
      throw new JobProviderError(
        SMARTRECRUITERS_SOURCE,
        'invalid_response',
        `SmartRecruiters company "${board.slug}": none of its ${seen} postings could be read`,
      );
    }
    return {
      status: 'ok',
      companyName,
      listedIds: [...jobs.keys()],
      jobs: [...jobs.values()],
    };
  }

  /**
   * A posting's description and page URL, from its detail.
   *
   * @throws JobProviderError when the request fails (a 404 for a posting
   *   closed since its list read), or (`invalid_response`) when the detail
   *   has no usable posting URL
   */
  async readDescription(
    job: DescriptionTarget,
    signal?: AbortSignal,
  ): Promise<JobDescription> {
    const detail = smartRecruitersPostingDetail(
      await this.http.get<unknown>(
        `${postingsPath(job.slug)}/${encodeURIComponent(job.externalId)}`,
        {},
        { signal },
      ),
    );
    if (!detail) {
      throw new JobProviderError(
        SMARTRECRUITERS_SOURCE,
        'invalid_response',
        `SmartRecruiters posting ${job.externalId} has no posting URL`,
      );
    }
    return detail;
  }
}

/** The path of a company's postings. */
function postingsPath(slug: string): string {
  return `/v1/companies/${encodeURIComponent(slug)}/postings`;
}
