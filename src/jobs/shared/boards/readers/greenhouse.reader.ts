import { Inject, Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { JobProviderError } from '../../errors/job-errors';
import {
  GREENHOUSE_SOURCE,
  GreenhouseJob,
  greenhouseJobListing,
  greenhouseOfficeNames,
} from '../../providers/ats/greenhouse.mapping';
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
  type StoredBoardPosting,
  isRateLimited,
  isoDateOrNull,
  missingBoard,
} from './board-reader';

/**
 * Share of a board's jobs needing a description from which the whole
 * board is read again with `content=true` instead of one call per job:
 * the answer then carries at most 4 times the text needed, and per-job
 * calls never exceed a quarter of the board in requests.
 */
export const GREENHOUSE_WHOLE_BOARD_SHARE = 0.25;

/**
 * Greenhouse boards for the board index (`boards-api.greenhouse.io`).
 *
 * A board never read is read once whole, descriptions and offices
 * included (`GET /v1/boards/{token}/jobs?content=true`). Later reads list
 * it without `content`; a job that is new, has no description, or whose
 * `updated_at` differs from the one its description was read for needs
 * one. When those are at least {@link GREENHOUSE_WHOLE_BOARD_SHARE} of the
 * board's jobs, the board is read whole again; else each is read alone
 * (`GET /v1/boards/{token}/jobs/{id}`), and a call that fails (a job
 * closed since the list, say) marks that job's description failed. Every
 * call is made before the board's write, so a job's row is written once
 * with its final mapping. A list answer has no `offices`: the job is
 * mapped with those stored from its last content or one-job answer, so
 * both answers map it the same way ({@link greenhouseJobListing}).
 */
@Injectable()
export class GreenhouseReader implements BoardReader {
  readonly site = 'greenhouse';
  readonly usage: RequestUsage;
  private readonly logger = new LoggerService(GreenhouseReader.name);
  private readonly http: BoardHttpClient;

  constructor(@Inject(BOARD_INDEX_CLIENTS) clients: BoardIndexClients) {
    this.http = clients.greenhouse;
    this.usage = clients.usage.greenhouse;
  }

  /** Reads `board` as described on the class. */
  async readBoard(
    board: BoardRef,
    stored: ReadonlyMap<string, StoredBoardPosting>,
    signal?: AbortSignal,
  ): Promise<BoardRead> {
    if (board.status === 'pending') {
      return this.readWhole(board, stored, signal);
    }
    const listed = await this.fetchJobs(board, false, signal);
    if (!listed) {
      return missingBoard();
    }
    const jobs = this.mapJobs(board, listed, stored, false);
    const needed = jobs.filter((job) =>
      needsDescription(job, stored.get(job.listing.id)),
    );
    if (
      needed.length > 0 &&
      needed.length >= GREENHOUSE_WHOLE_BOARD_SHARE * jobs.length
    ) {
      return this.readWhole(board, stored, signal);
    }
    const byId = new Map(jobs.map((job, index) => [job.listing.id, index]));
    for (const job of needed) {
      const index = byId.get(job.listing.id) ?? -1;
      jobs[index] = await this.readOne(board, job, stored, signal);
    }
    return result(jobs, listed);
  }

  /** One job's description and page URL, from its one-job answer. */
  async readDescription(
    job: DescriptionTarget,
    signal?: AbortSignal,
  ): Promise<JobDescription> {
    const answer = await this.http.get<GreenhouseJob>(
      jobPath(job.slug, job.externalId),
      {},
      { signal },
    );
    const listing =
      answer && typeof answer === 'object'
        ? greenhouseJobListing(answer, '')
        : null;
    if (!listing) {
      throw new JobProviderError(
        GREENHOUSE_SOURCE,
        'invalid_response',
        `Greenhouse job ${job.externalId} could not be read`,
      );
    }
    return { description: listing.description, url: listing.url };
  }

  /** The whole board with `content=true`: every job described. */
  private async readWhole(
    board: BoardRef,
    stored: ReadonlyMap<string, StoredBoardPosting>,
    signal?: AbortSignal,
  ): Promise<BoardRead> {
    const listed = await this.fetchJobs(board, true, signal);
    return listed
      ? result(this.mapJobs(board, listed, stored, true), listed)
      : missingBoard();
  }

  /**
   * The board's `jobs`; null when the board answers 404.
   *
   * @throws JobProviderError when the request fails, or
   *   (`invalid_response`) when `jobs` is not an array
   */
  private async fetchJobs(
    board: BoardRef,
    content: boolean,
    signal?: AbortSignal,
  ): Promise<unknown[] | null> {
    let response: { jobs?: unknown };
    try {
      response = await this.http.get<{ jobs?: unknown }>(
        boardPath(board.slug),
        content ? { content: 'true' } : {},
        { signal },
      );
    } catch (error) {
      if (
        error instanceof JobProviderError &&
        error.status === 404 &&
        !signal?.aborted
      ) {
        return null;
      }
      throw error;
    }
    if (!Array.isArray(response?.jobs)) {
      throw new JobProviderError(
        GREENHOUSE_SOURCE,
        'invalid_response',
        `Greenhouse board "${board.slug}" returned unexpected response structure`,
      );
    }
    return response.jobs as unknown[];
  }

  /**
   * The jobs of an answer, skipping those without an id, a title or a job
   * page URL; with descriptions when `content` is set.
   *
   * @throws JobProviderError `invalid_response` when none of them can be
   *   read (a changed shape, not an empty board)
   */
  private mapJobs(
    board: BoardRef,
    jobs: unknown[],
    stored: ReadonlyMap<string, StoredBoardPosting>,
    content: boolean,
  ): BoardJobInput[] {
    const inputs: BoardJobInput[] = [];
    for (const job of jobs) {
      const input =
        job && typeof job === 'object'
          ? jobInput(job as GreenhouseJob, stored, content)
          : null;
      if (input) {
        inputs.push(input);
      } else {
        this.logger.debug(
          `Greenhouse job without an id, a title or a URL skipped on board "${board.slug}"`,
        );
      }
    }
    if (jobs.length > 0 && inputs.length === 0) {
      throw new JobProviderError(
        GREENHOUSE_SOURCE,
        'invalid_response',
        `Greenhouse board "${board.slug}": none of its ${jobs.length} jobs could be read`,
      );
    }
    return inputs;
  }

  /**
   * `job` with its description, offices and listing from its one-job
   * answer; marked failed (as listed) when that call fails.
   *
   * @throws JobProviderError when the call is throttled or aborted: the
   *   refresher reads the board again
   */
  private async readOne(
    board: BoardRef,
    job: BoardJobInput,
    stored: ReadonlyMap<string, StoredBoardPosting>,
    signal?: AbortSignal,
  ): Promise<BoardJobInput> {
    try {
      const answer = await this.http.get<GreenhouseJob>(
        jobPath(board.slug, job.listing.id),
        {},
        { signal },
      );
      const read =
        answer && typeof answer === 'object'
          ? jobInput(answer, stored, true)
          : null;
      if (read && read.listing.id === job.listing.id) {
        return read;
      }
      this.logger.debug(
        `Greenhouse job ${job.listing.id} of board "${board.slug}": its one-job answer could not be read`,
      );
    } catch (error) {
      if (isRateLimited(error) || signal?.aborted) {
        throw error;
      }
      this.logger.debug(
        `Greenhouse job ${job.listing.id} of board "${board.slug}": description failed (${error instanceof Error ? error.message : 'unknown error'})`,
      );
    }
    return { ...job, descriptionFailed: true };
  }
}

/** The path of a board's jobs. */
function boardPath(slug: string): string {
  return `/v1/boards/${encodeURIComponent(slug)}/jobs`;
}

/** The path of one job of a board. */
function jobPath(slug: string, id: string): string {
  return `${boardPath(slug)}/${encodeURIComponent(id)}`;
}

/**
 * One job as the index stores it, or null when it cannot be read. A list
 * answer has no offices: the stored ones map it.
 */
function jobInput(
  job: GreenhouseJob,
  stored: ReadonlyMap<string, StoredBoardPosting>,
  content: boolean,
): BoardJobInput | null {
  const id = typeof job.id === 'number' || typeof job.id === 'string';
  const storedOffices = id
    ? (stored.get(String(job.id).trim())?.officeNames ?? [])
    : [];
  const listing = greenhouseJobListing(job, '', storedOffices);
  if (!listing) {
    return null;
  }
  return {
    listing,
    description: content ? listing.description : null,
    sourceUpdatedAt: isoDateOrNull(job.updated_at),
    officeNames: greenhouseOfficeNames(job) ?? storedOffices,
  };
}

/**
 * Whether a listed job needs its description read: new, never described,
 * or changed (`updated_at`) since its description was read.
 */
function needsDescription(
  job: BoardJobInput,
  stored: StoredBoardPosting | undefined,
): boolean {
  return (
    !stored ||
    !stored.described ||
    (stored.descriptionSourceUpdatedAt?.getTime() ?? null) !==
      (job.sourceUpdatedAt?.getTime() ?? null)
  );
}

/** The read of an answer's mapped `jobs`, named by its first company name. */
function result(jobs: BoardJobInput[], raw: unknown[]): BoardRead {
  const named = raw.find(
    (job): job is { company_name: string } =>
      !!job &&
      typeof (job as GreenhouseJob).company_name === 'string' &&
      (job as { company_name: string }).company_name.trim() !== '',
  );
  return {
    status: 'ok',
    companyName: named?.company_name.trim(),
    listedIds: jobs.map((job) => job.listing.id),
    jobs,
  };
}
