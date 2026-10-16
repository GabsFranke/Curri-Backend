import type { JobListing } from '../../../types/job.types';
import { JobProviderError } from '../../errors/job-errors';
import type { BoardStatus } from '../board-schedule';
import type { BoardSite } from '../board-sites';
import type { RequestUsage } from './board-index-clients';

/** The board a reader reads: its registry row. */
export interface BoardRef {
  id: string;
  /** As found (case kept), used in the API path; Lever EU `eu:<slug>`. */
  slug: string;
  /** `pending`: never read before. */
  status: BoardStatus;
}

/**
 * What the index keeps of one job between reads of its board: Greenhouse
 * decides from it which jobs need a description, and maps a list answer
 * with the stored offices.
 */
export interface StoredBoardPosting {
  /** Its `job_postings.id`. */
  postingId: string;
  /** Greenhouse `updated_at` at the last write. */
  sourceUpdatedAt: Date | null;
  /** The `updated_at` the stored description was read for. */
  descriptionSourceUpdatedAt: Date | null;
  /** Whether its full text is stored (`description_complete`). */
  described: boolean;
  /** Greenhouse office names from the last content or one-job answer. */
  officeNames: string[];
}

/** One job a read found, as the index stores it. */
export interface BoardJobInput {
  /**
   * The mapped listing (`id` is the external id). `company` is the job's
   * own name, empty when the feed names none; `description` is not read
   * (see {@link description}).
   */
  listing: JobListing;
  /** Plain text, capped; null when this read fetched none. */
  description: string | null;
  /** Greenhouse `updated_at`; null for the other sites. */
  sourceUpdatedAt: Date | null;
  /** Greenhouse office names the listing was mapped with. */
  officeNames: readonly string[];
  /** A one-job detail call for its description failed. */
  descriptionFailed?: boolean;
}

/**
 * What one read of a board found: `missing` for a 404 (no jobs listed),
 * else the jobs it lists (`listedIds`, each one in `jobs`) and the
 * company name its feed gives, if any.
 */
export interface BoardRead {
  status: 'ok' | 'missing';
  companyName?: string;
  listedIds: string[];
  jobs: BoardJobInput[];
}

/** A stored job whose description is fetched by the backlog. */
export interface DescriptionTarget {
  /** Its `job_postings.id`. */
  id: string;
  externalId: string;
  /** The slug of the board that owns it (its earliest listing). */
  slug: string;
}

/** A description fetched by the backlog, with the job page URL when it gives one. */
export interface JobDescription {
  description: string;
  url?: string;
}

/**
 * Reads the boards of one site for the board index. A reader never
 * catches a throttle (`rate_limited`) or an abort: the refresher pauses
 * the site and reads the same board again, or stops. Any other failure of
 * the board's list throws; a failed one-job description call marks that
 * job instead.
 */
export interface BoardReader {
  readonly site: BoardSite;
  /** Responses and bytes received by the site's clients so far. */
  readonly usage: RequestUsage;
  /**
   * Reads every job `board` lists, with `stored` (the index's jobs of the
   * board, by external id) as the reader needs it.
   */
  readBoard(
    board: BoardRef,
    stored: ReadonlyMap<string, StoredBoardPosting>,
    signal?: AbortSignal,
  ): Promise<BoardRead>;
  /** One stored job's description; absent when the list gives every text. */
  readDescription?(
    job: DescriptionTarget,
    signal?: AbortSignal,
  ): Promise<JobDescription>;
}

/** The read of a board that answered 404. */
export function missingBoard(): BoardRead {
  return { status: 'missing', listedIds: [], jobs: [] };
}

/** Whether `error` is a throttle the HTTP client did not wait out. */
export function isRateLimited(error: unknown): error is JobProviderError {
  return error instanceof JobProviderError && error.kind === 'rate_limited';
}

/** Whether `error` is a 404 answer. */
export function isNotFound(error: unknown): boolean {
  return error instanceof JobProviderError && error.status === 404;
}

/** An ISO 8601 date-time as a Date; null when missing or invalid. */
export function isoDateOrNull(value: unknown): Date | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const date = new Date(value.trim());
  return Number.isNaN(date.getTime()) ? null : date;
}
