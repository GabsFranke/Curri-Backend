import { LoggerService } from '../../../../logger/logger.service';
import { ProviderHttpClient } from '../../providers/http/provider-http-client';
import type { BoardSite } from '../board-sites';

/** User-Agent of every board index request. */
export const BOARD_INDEX_USER_AGENT =
  'Curri-BoardIndex/1.0 (+https://curri-ai.com)';

/**
 * Minimum gap between two request starts, per site (Lever: per host), for
 * the job only: Lever's robots.txt asks `Crawl-delay: 1`, and nothing is
 * known about faster rates on the other sites. A constant: the live
 * providers' `<SITE>_MIN_INTERVAL_MS` do not apply.
 */
export const BOARD_INDEX_MIN_INTERVAL_MS = 1_000;

/** Per-attempt timeout: whole boards run to several MB. */
export const BOARD_REQUEST_TIMEOUT_MS = 60_000;

/** Retries after a network error, a timeout or a 5xx. */
export const BOARD_REQUEST_RETRIES = 2;

/** Wait before such a retry. */
export const BOARD_REQUEST_RETRY_DELAY_MS = 5_000;

/** Longest throttle wait the client waits out itself. */
export const BOARD_MAX_THROTTLE_WAIT_MS = 5 * 60_000;

/** Throttle waits one call may make before it fails as `rate_limited`. */
export const BOARD_MAX_THROTTLE_RETRIES = 3;

/** Dependency token of {@link BoardIndexClients}. */
export const BOARD_INDEX_CLIENTS = Symbol('BOARD_INDEX_CLIENTS');

/** Responses received by a site's clients, and their decoded bytes. */
export interface RequestUsage {
  requests: number;
  bytes: number;
}

/** What a reader uses of a {@link ProviderHttpClient}. */
export type BoardHttpClient = Pick<ProviderHttpClient, 'get'>;

/**
 * The board index job's own HTTP clients, one per API host, apart from the
 * live providers' clients and settings, and what each site received.
 */
export interface BoardIndexClients {
  greenhouse: BoardHttpClient;
  lever: BoardHttpClient;
  /** `api.eu.lever.co`, with its own spacing. */
  leverEu: BoardHttpClient;
  ashby: BoardHttpClient;
  smartrecruiters: BoardHttpClient;
  usage: Record<BoardSite, RequestUsage>;
}

/**
 * Builds the job's clients: {@link BOARD_INDEX_MIN_INTERVAL_MS} apart,
 * the index User-Agent, {@link BOARD_REQUEST_TIMEOUT_MS} per attempt,
 * {@link BOARD_REQUEST_RETRIES} retries {@link BOARD_REQUEST_RETRY_DELAY_MS}
 * apart, throttles of up to {@link BOARD_MAX_THROTTLE_WAIT_MS} waited out
 * {@link BOARD_MAX_THROTTLE_RETRIES} times, and 404 left to the readers.
 * Each response counts in its site's {@link RequestUsage}.
 */
export function createBoardIndexClients(): BoardIndexClients {
  const usage: Record<BoardSite, RequestUsage> = {
    greenhouse: { requests: 0, bytes: 0 },
    lever: { requests: 0, bytes: 0 },
    ashby: { requests: 0, bytes: 0 },
    smartrecruiters: { requests: 0, bytes: 0 },
  };
  const client = (
    site: BoardSite,
    label: string,
    baseURL: string,
    loggerName: string,
  ): ProviderHttpClient =>
    new ProviderHttpClient({
      source: site,
      label,
      baseURL,
      logger: new LoggerService(loggerName),
      minIntervalMs: BOARD_INDEX_MIN_INTERVAL_MS,
      userAgent: BOARD_INDEX_USER_AGENT,
      onResponse: (bytes) => {
        usage[site].requests += 1;
        usage[site].bytes += bytes;
      },
      timeoutMs: BOARD_REQUEST_TIMEOUT_MS,
      maxRetries: BOARD_REQUEST_RETRIES,
      retryDelayMs: BOARD_REQUEST_RETRY_DELAY_MS,
      maxThrottleWaitMs: BOARD_MAX_THROTTLE_WAIT_MS,
      maxThrottleRetries: BOARD_MAX_THROTTLE_RETRIES,
      // An unknown board or posting: the reader handles it.
      expectedStatuses: [404],
    });
  return {
    greenhouse: client(
      'greenhouse',
      'Greenhouse API',
      'https://boards-api.greenhouse.io',
      'GreenhouseReader',
    ),
    lever: client('lever', 'Lever API', 'https://api.lever.co', 'LeverReader'),
    leverEu: client(
      'lever',
      'Lever EU API',
      'https://api.eu.lever.co',
      'LeverReader',
    ),
    ashby: client(
      'ashby',
      'Ashby API',
      'https://api.ashbyhq.com',
      'AshbyReader',
    ),
    smartrecruiters: client(
      'smartrecruiters',
      'SmartRecruiters API',
      'https://api.smartrecruiters.com',
      'SmartRecruitersReader',
    ),
    usage,
  };
}
