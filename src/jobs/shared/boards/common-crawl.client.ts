import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import type { ProviderCallOptions } from '../../interfaces/job-provider.interface';
import { JobProviderError } from '../errors/job-errors';
import { ProviderHttpClient } from '../providers/http/provider-http-client';
import { BOARD_HOSTS, BOARD_SITES, type BoardSite } from './board-sites';
import { boardRefFromUrl, boardSlugKey } from './board-url.util';
import {
  BOARD_INDEX_USER_AGENT,
  BOARD_REQUEST_TIMEOUT_MS,
} from './readers/board-index-clients';

/** Origin of the Common Crawl index server. */
export const COMMON_CRAWL_INDEX_ORIGIN = 'https://index.commoncrawl.org';

/** Minimum gap between two requests to the index server. */
export const COMMON_CRAWL_MIN_INTERVAL_MS = 3_000;

/**
 * Waits before the retries of a request that failed on the network, timed
 * out or got a 5xx (other than a 503): the index server often drops
 * connections. After the last one the request fails.
 */
export const COMMON_CRAWL_RETRY_WAITS_MS: readonly number[] = [
  5_000, 10_000, 15_000,
];

/**
 * Longest `Retry-After` of a throttle (503 or 429) that is waited out; the
 * client waits a throttle without one for its default pause (60 s), as
 * many times as it takes, until the caller aborts.
 */
export const COMMON_CRAWL_MAX_THROTTLE_WAIT_MS = 30 * 60_000;

/** Reads of one index page at most ({@link CommonCrawlClient.readHostPage}). */
export const CRAWL_PAGE_MAX_READS = 4;

/** `CC-MAIN-<year>-<week>`: the id of a crawl the index serves. */
const CRAWL_ID_PATTERN = /^CC-MAIN-(\d{4})-(\d{2})$/;

/** One crawl of the index's `collinfo.json`. */
export interface CommonCrawl {
  /** `CC-MAIN-2026-39`. */
  id: string;
  /** `September 2026 Index`. */
  name: string;
  /** The crawl's CDX endpoint (`cdx-api`). */
  cdxApi: string;
}

/** A board slug of a crawl, and its captures. */
export interface CrawlSlug {
  /** As found (case kept); a Lever EU board is `eu:<slug>`. */
  slug: string;
  /** Captured URLs naming the board, the most in one read. */
  captures: number;
}

/** One index page of a host, read until two reads agree. */
export interface CrawlPageRead {
  host: string;
  page: number;
  /** The line count of each read, in order; 0 for a failed read (404, no line). */
  reads: number[];
  /**
   * Whether two reads returned the same line count and none returned more:
   * a page comes back short with HTTP 200, never long. A read that
   * answered 404 or no line never counts.
   */
  stable: boolean;
  /** The slugs of every read, merged: one per slug key. */
  slugs: CrawlSlug[];
  /**
   * Why the page failed: its last read failed after its retries, or every
   * read answered 404 or no line. The page is not stable.
   */
  error?: string;
}

/** Options of {@link CommonCrawlClient.readHost}. */
export interface CrawlHostOptions extends ProviderCallOptions {
  /** Pages not to read (they agreed in an earlier run). */
  skipPages?: ReadonlySet<number>;
  /** Called with each page read and the host's page count, before the next page starts. */
  onPage?: (read: CrawlPageRead, pages: number) => Promise<void> | void;
}

/** What {@link CommonCrawlClient.readHost} read. */
export interface CrawlHostRead {
  host: string;
  /** The host's index pages in the crawl. */
  pages: number;
  /** The pages read, in order. */
  read: CrawlPageRead[];
}

/** The site whose boards `host` serves; throws for any other host. */
function siteOfHost(host: string): BoardSite {
  const site = BOARD_SITES.find((candidate) =>
    BOARD_HOSTS[candidate].includes(host),
  );
  if (!site) {
    throw new Error(`${host} is not a board host`);
  }
  return site;
}

/** `[year, week]` of a crawl id; `[0, 0]` for an id of another form (the oldest crawls). */
function crawlOrder(id: string): [number, number] {
  const match = CRAWL_ID_PATTERN.exec(id);
  return match ? [Number(match[1]), Number(match[2])] : [0, 0];
}

/**
 * The records of an index page: one per line of the NDJSON body. A body
 * of one line comes back already parsed (the HTTP client parses JSON
 * bodies), so an object is that one line.
 */
function pageRecords(data: unknown): unknown[] {
  if (typeof data === 'string') {
    return data
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line): unknown => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      });
  }
  return data && typeof data === 'object' ? [data] : [];
}

/**
 * The board slugs of one read of a `site` page, one per slug key, with the
 * lines naming each: the first path part of each line's `url`,
 * percent-decoded (a malformed escape skips the line), case kept, `eu:`
 * on Lever's EU host, reserved names and anything else that is no board
 * slug dropped ({@link boardRefFromUrl}). A line whose `status` is a 4xx
 * is skipped: a capture of a board that answered 404 must not bring a
 * retired board back. A cased form of a slug replaces its all-lowercase
 * form.
 */
function slugsOfRead(
  site: BoardSite,
  records: readonly unknown[],
): Map<string, CrawlSlug> {
  const found = new Map<string, CrawlSlug>();
  for (const record of records) {
    const { url, status } = (record ?? {}) as {
      url?: unknown;
      status?: unknown;
    };
    if (
      (typeof status === 'string' || typeof status === 'number') &&
      String(status).startsWith('4')
    ) {
      continue;
    }
    const ref = typeof url === 'string' ? boardRefFromUrl(url) : null;
    if (ref?.site !== site) {
      continue;
    }
    const key = boardSlugKey(ref.slug);
    const seen = found.get(key);
    if (!seen) {
      found.set(key, { slug: ref.slug, captures: 1 });
      continue;
    }
    seen.captures += 1;
    if (seen.slug === key) {
      seen.slug = ref.slug;
    }
  }
  return found;
}

/**
 * Whether the reads of a page agree: two of them returned the same line
 * count, and none returned more (a longer read proves the equal ones
 * short). A read of no line failed (a page inside the page count holds
 * captures), so it never counts.
 */
function readsAgree(reads: readonly number[]): boolean {
  const most = Math.max(...reads);
  return most > 0 && reads.filter((count) => count === most).length >= 2;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * Reads the Common Crawl index (`index.commoncrawl.org`) for company board
 * slugs: the crawls it serves, and the captured URLs of a board host in
 * one crawl, page by page.
 *
 * Its own HTTP client: the index User-Agent,
 * {@link COMMON_CRAWL_MIN_INTERVAL_MS} between requests,
 * {@link BOARD_REQUEST_TIMEOUT_MS} per attempt. A request that fails on
 * the network, times out or gets a 5xx is retried after each of
 * {@link COMMON_CRAWL_RETRY_WAITS_MS}; a 503 or a 429 is a throttle,
 * waited out and the same request retried until the caller aborts. A 404
 * to the page count means the index holds no capture of the host; a page
 * read that answers 404 or no line is a failed read. Request parameters
 * are never logged.
 */
@Injectable()
export class CommonCrawlClient {
  private readonly http: ProviderHttpClient;

  constructor() {
    this.http = new ProviderHttpClient({
      source: 'common-crawl',
      label: 'Common Crawl index',
      baseURL: COMMON_CRAWL_INDEX_ORIGIN,
      logger: new LoggerService(CommonCrawlClient.name),
      minIntervalMs: COMMON_CRAWL_MIN_INTERVAL_MS,
      userAgent: BOARD_INDEX_USER_AGENT,
      timeoutMs: BOARD_REQUEST_TIMEOUT_MS,
      // The waits of COMMON_CRAWL_RETRY_WAITS_MS are this class's.
      maxRetries: 0,
      maxThrottleWaitMs: COMMON_CRAWL_MAX_THROTTLE_WAIT_MS,
      maxThrottleRetries: Number.POSITIVE_INFINITY,
      classifyFailure: ({ status }) =>
        status === 503 || status === 429 ? { kind: 'throttled' } : undefined,
      expectedStatuses: [404],
    });
  }

  /**
   * The crawls the index serves (`collinfo.json`), newest first by id
   * (`CC-MAIN-<year>-<week>`), whatever the order of the answer.
   *
   * @throws JobProviderError when the request fails or the answer is no
   *   list of crawls
   */
  async listCrawls(call: ProviderCallOptions = {}): Promise<CommonCrawl[]> {
    const data = await this.get('/collinfo.json', {}, call);
    if (!Array.isArray(data)) {
      throw new JobProviderError(
        'common-crawl',
        'invalid_response',
        'Common Crawl index collinfo.json is not a list',
      );
    }
    const crawls = (data as Array<Record<string, unknown>>)
      .filter((crawl) => typeof crawl?.id === 'string')
      .map(
        (crawl): CommonCrawl => ({
          id: crawl.id as string,
          name: typeof crawl.name === 'string' ? crawl.name : '',
          cdxApi: typeof crawl['cdx-api'] === 'string' ? crawl['cdx-api'] : '',
        }),
      );
    return crawls.sort((a, b) => {
      const [yearA, weekA] = crawlOrder(a.id);
      const [yearB, weekB] = crawlOrder(b.id);
      return yearB - yearA || weekB - weekA;
    });
  }

  /**
   * How many index pages `host` has in crawl `crawlId`
   * (`showNumPages=true`); 0 when the index holds no capture of it.
   *
   * @throws JobProviderError when the request fails or the answer has no
   *   page count
   */
  async pageCount(
    crawlId: string,
    host: string,
    call: ProviderCallOptions = {},
  ): Promise<number> {
    const data = await this.get(
      this.indexPath(crawlId),
      { ...this.hostParams(host), showNumPages: 'true' },
      call,
    );
    if (data === null) {
      return 0;
    }
    const pages = (data as { pages?: unknown }).pages;
    if (typeof pages !== 'number' || !Number.isInteger(pages) || pages < 0) {
      throw new JobProviderError(
        'common-crawl',
        'invalid_response',
        `Common Crawl index gave no page count for ${host}`,
      );
    }
    return pages;
  }

  /**
   * Reads page `page` of `host` in crawl `crawlId` until two reads return
   * the same line count and none returned more, at most
   * {@link CRAWL_PAGE_MAX_READS} times, and merges the slugs of every
   * read: the index answers short pages with HTTP 200. A read that
   * answers 404 or no line failed (the page is inside the page count) and
   * never counts toward agreement; when every read failed so, the page
   * has an `error`. A page whose reads never agree is not
   * {@link CrawlPageRead.stable}. A read that fails after its retries
   * ends the reads (`error`); the slugs of the reads before it are kept.
   *
   * @throws JobProviderError when the caller aborted during a read, or a
   *   read could not start before the caller's deadline
   */
  async readHostPage(
    crawlId: string,
    host: string,
    page: number,
    call: ProviderCallOptions = {},
  ): Promise<CrawlPageRead> {
    const site = siteOfHost(host);
    const reads: number[] = [];
    const merged = new Map<string, CrawlSlug>();
    let error: string | undefined;
    while (reads.length < CRAWL_PAGE_MAX_READS) {
      let records: unknown[];
      try {
        records = pageRecords(
          await this.get(
            this.indexPath(crawlId),
            { ...this.hostParams(host), page: String(page) },
            call,
          ),
        );
      } catch (failure) {
        if (
          call.signal?.aborted ||
          (failure instanceof JobProviderError && failure.notSent)
        ) {
          throw failure;
        }
        error = describe(failure);
        break;
      }
      reads.push(records.length);
      for (const [key, found] of slugsOfRead(site, records)) {
        const seen = merged.get(key);
        if (!seen) {
          merged.set(key, found);
          continue;
        }
        seen.captures = Math.max(seen.captures, found.captures);
        if (seen.slug === key) {
          seen.slug = found.slug;
        }
      }
      if (readsAgree(reads)) {
        break;
      }
    }
    if (error === undefined && reads.every((count) => count === 0)) {
      error = 'every read of the page answered 404 or no line';
    }
    return {
      host,
      page,
      reads,
      stable: error === undefined && readsAgree(reads),
      slugs: [...merged.values()],
      ...(error === undefined ? {} : { error }),
    };
  }

  /**
   * Reads every page of `host` in crawl `crawlId` but `skipPages`, in
   * order ({@link readHostPage}), handing each to `onPage`. No page starts
   * once the caller aborted; the pages read until then are returned.
   *
   * @throws JobProviderError when the page count cannot be read, or as
   *   {@link readHostPage} does
   */
  async readHost(
    crawlId: string,
    host: string,
    options: CrawlHostOptions = {},
  ): Promise<CrawlHostRead> {
    const { skipPages, onPage, ...call } = options;
    const pages = await this.pageCount(crawlId, host, call);
    const read: CrawlPageRead[] = [];
    for (let page = 0; page < pages; page += 1) {
      if (skipPages?.has(page)) {
        continue;
      }
      if (call.signal?.aborted) {
        break;
      }
      const result = await this.readHostPage(crawlId, host, page, call);
      read.push(result);
      await onPage?.(result, pages);
    }
    return { host, pages, read };
  }

  /** One GET through the HTTP client (a seam for specs). */
  protected fetch(
    path: string,
    params: Record<string, string>,
    call: ProviderCallOptions,
  ): Promise<unknown> {
    return this.http.get<unknown>(path, params, call);
  }

  /** The CDX path of a crawl. */
  private indexPath(crawlId: string): string {
    return `/${encodeURIComponent(crawlId)}-index`;
  }

  /** The query of every capture of `host`: its URL and status, one JSON line each. */
  private hostParams(host: string): Record<string, string> {
    return { url: `${host}/*`, output: 'json', fl: 'url,status' };
  }

  /**
   * GET `path`; null when the index answers 404 (no capture). A network
   * error, a timeout or a 5xx is retried after each of
   * {@link COMMON_CRAWL_RETRY_WAITS_MS}.
   */
  private async get(
    path: string,
    params: Record<string, string>,
    call: ProviderCallOptions,
  ): Promise<unknown> {
    for (let retry = 0; ; retry += 1) {
      try {
        return await this.fetch(path, params, call);
      } catch (error) {
        if (error instanceof JobProviderError && error.status === 404) {
          return null;
        }
        const wait = COMMON_CRAWL_RETRY_WAITS_MS[retry];
        const retryable =
          error instanceof JobProviderError &&
          !error.notSent &&
          (error.kind === 'timeout' ||
            (error.kind === 'http' &&
              (error.status === undefined || error.status >= 500)));
        if (wait === undefined || !retryable || call.signal?.aborted) {
          throw error;
        }
        await sleep(wait, call.signal);
        if (call.signal?.aborted) {
          throw error;
        }
      }
    }
  }
}
