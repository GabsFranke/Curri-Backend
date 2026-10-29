import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { JobProviderError } from '../errors/job-errors';
import { MANUAL_POSTING_SOURCE } from '../postings/posting.constants';
import { BackgroundLeaseService } from './background-lease.service';
import { BoardRegistryService, type NewBoard } from './board-registry.service';
import {
  BOARD_HOSTS,
  BOARD_SITES,
  type BoardSite,
  boardSiteSwitch,
} from './board-sites';
import {
  boardDisplayName,
  boardRefFromUrl,
  boardSlugKey,
} from './board-url.util';
import { BoardWriteQueue } from './board-write-queue';
import { CommonCrawlClient } from './common-crawl.client';

/**
 * How far before the last link scan the next one starts reading: it
 * catches postings committed late, and adding a board twice is harmless.
 */
export const LINK_SCAN_OVERLAP_MS = 60 * 60 * 1000;

/**
 * Longest a crawl check runs in one run, so a Common Crawl index that
 * throttles or fails all day never holds back the site passes; the pages
 * not agreed yet are read on the next run.
 */
export const CRAWL_CHECK_BUDGET_MS = 30 * 60 * 1000;

/** What one site's link scan found ({@link BoardDiscoveryService.learnFromPostings}). */
export interface LinkScanResult {
  site: BoardSite;
  /** Postings read whose URL is on one of the site's board hosts. */
  postings: number;
  /** Boards new to the registry. */
  added: number;
  /** Retired boards set back to `pending`. */
  revived: number;
}

/** Options of {@link BoardDiscoveryService.reseedFromCrawls}. */
export interface CrawlCheckOptions {
  /**
   * The run's stop time: from then on no request starts, and the one in
   * flight is aborted.
   */
  stopAt?: Date;
  /** Aborts the check (SIGTERM, a lost lease). */
  signal?: AbortSignal;
}

/**
 * Why a crawl check ended: `budget used` when {@link CRAWL_CHECK_BUDGET_MS}
 * ran out before the run's stop time.
 */
export type CrawlCheckEnd =
  | 'finished'
  | 'stop time reached'
  | 'budget used'
  | 'stopped';

/** What a crawl check read of one host. */
export interface CrawlHostResult {
  host: string;
  /** The host's index pages; null when they could not be counted. */
  pages: number | null;
  /** Pages read this run. */
  read: number;
  /** Pages whose reads never agreed: read again next run. */
  unstable: number;
  /** Pages whose read failed: read again next run. */
  failed: number;
}

/** What a crawl check did for one site. */
export interface CrawlSiteResult {
  site: BoardSite;
  /** The site had read the crawl in full already: nothing was read. */
  upToDate: boolean;
  hosts: CrawlHostResult[];
  /** Distinct board slugs the pages read named. */
  slugs: number;
  /** Boards new to the registry. */
  added: number;
  /** Missing or retired boards set back to `pending`. */
  revived: number;
  /** Every page of every host agreed once: `last_crawl_id` is the crawl. */
  finished: boolean;
}

/** What {@link BoardDiscoveryService.reseedFromCrawls} did. */
export interface CrawlCheckResult {
  /**
   * The newest crawl; null when the check stopped before it knew it, or
   * no site is enabled (the index was not asked).
   */
  crawlId: string | null;
  /** The enabled sites checked, in order. */
  sites: CrawlSiteResult[];
  ended: CrawlCheckEnd;
}

/**
 * A crawl in progress (`board_index_sites.crawl_state`): per host, its
 * page count and the pages whose reads agreed.
 */
interface CrawlState {
  crawlId: string;
  hosts: Record<string, HostProgress>;
}

/** One host of a {@link CrawlState}. */
interface HostProgress {
  pages: number;
  agreed: number[];
}

/**
 * The stored progress of crawl `crawlId`, cleaned; an empty one when the
 * stored progress is of another crawl or unreadable.
 */
function crawlStateOf(stored: unknown, crawlId: string): CrawlState {
  const state: CrawlState = { crawlId, hosts: {} };
  const saved = stored as { crawlId?: unknown; hosts?: unknown } | null;
  if (
    saved?.crawlId !== crawlId ||
    !saved.hosts ||
    typeof saved.hosts !== 'object'
  ) {
    return state;
  }
  for (const [host, value] of Object.entries(
    saved.hosts as Record<string, unknown>,
  )) {
    const { pages, agreed } = (value ?? {}) as {
      pages?: unknown;
      agreed?: unknown;
    };
    if (
      typeof pages !== 'number' ||
      !Number.isInteger(pages) ||
      pages < 0 ||
      !Array.isArray(agreed)
    ) {
      continue;
    }
    const pageNumbers = agreed.filter(
      (page): page is number =>
        typeof page === 'number' &&
        Number.isInteger(page) &&
        page >= 0 &&
        page < pages,
    );
    state.hosts[host] = {
      pages,
      agreed: [...new Set(pageNumbers)].sort((a, b) => a - b),
    };
  }
  return state;
}

/**
 * The progress of `host` for a page count of `pages`: a new one when the
 * count changed (the agreed pages no longer name the same pages).
 */
function hostProgress(
  state: CrawlState,
  host: string,
  pages: number,
): HostProgress {
  const current = state.hosts[host];
  if (current?.pages === pages) {
    return current;
  }
  return (state.hosts[host] = { pages, agreed: [] });
}

/** Whether every page of a host agreed once. */
function hostDone(progress: HostProgress | undefined): boolean {
  return progress !== undefined && progress.agreed.length === progress.pages;
}

/** A stored posting whose URL may name a board. */
interface LinkRow {
  url: string;
  company: string;
  created_at: Date;
}

/** A Postgres regex matching http(s) URLs on the board hosts of `site`. */
function boardUrlPattern(site: BoardSite): string {
  const hosts = BOARD_HOSTS[site].map((host) => host.replace(/\./g, '\\.'));
  return `^https?://(${hosts.join('|')})/`;
}

/**
 * Finds company boards in the links of stored postings, and in the newest
 * Common Crawl crawl ({@link BoardDiscoveryService.reseedFromCrawls}).
 *
 * Per site, the postings of the sources other than the four board sites
 * (whose postings link to their own site) updated since the site's last
 * scan (`board_index_sites.link_scan_at`) minus
 * {@link LINK_SCAN_OVERLAP_MS}, whose URL is on one of the site's board
 * hosts, name boards: each new
 * one is added `pending` (origin `link`), named after the posting's
 * company (a `link` name, which replaces a name made from the slug), and
 * a retired one that a posting stored after its last read names comes
 * back to `pending`. The scan walks `job_postings_link_scan_idx` (the
 * postings of other sources by `updated_at`). It is not part of the
 * posting upsert, which is on every search's path.
 */
@Injectable()
export class BoardDiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lease: BackgroundLeaseService,
    private readonly registry: BoardRegistryService,
    private readonly queue: BoardWriteQueue,
    private readonly crawl: CommonCrawlClient,
  ) {}

  /**
   * Scans the postings for board links, site by site. Each site's boards
   * and its new `link_scan_at` (`now`) are written in one guarded
   * transaction, so the cursor moves only with what it found.
   *
   * @throws BoardLeaseLostError when the lease was lost; the site's writes
   *   roll back
   */
  async learnFromPostings(now: Date = new Date()): Promise<LinkScanResult[]> {
    const results: LinkScanResult[] = [];
    for (const site of BOARD_SITES) {
      results.push(await this.scanSite(site, now));
    }
    return results;
  }

  /**
   * Re-seeds the registry from the newest Common Crawl crawl. Per enabled
   * site (a site switched off by `JOBS_<NAME>_DISABLED=true` is not
   * crawled; with every site off the index is not asked at all) whose
   * `last_crawl_id` is another crawl, every index page of the site's
   * hosts not agreed yet is read
   * ({@link CommonCrawlClient.readHostPage}), and its slugs are written at
   * once with the site's progress, in one guarded transaction of the
   * write queue ({@link BoardRegistryService.mergeCrawlBoards}): new
   * boards come in `pending`, cased slugs replace lowercase ones, missing
   * and retired boards come back. A page whose reads never agreed, or
   * failed, keeps the slugs it gave and is read again on the next run;
   * `last_crawl_id` moves once every page of every host of the site
   * agreed. A host whose pages cannot be counted is tried again on the
   * next run.
   *
   * The check stops at `stopAt` or {@link CRAWL_CHECK_BUDGET_MS} after it
   * started, whichever comes first, or once `signal` aborts: no request
   * starts and the one in flight is aborted; what was written stays, and
   * the pages not agreed yet are read on the next run.
   *
   * @throws JobProviderError when the crawls cannot be listed
   * @throws BoardLeaseLostError when the lease was lost; the write in
   *   flight rolls back
   */
  async reseedFromCrawls(
    options: CrawlCheckOptions = {},
  ): Promise<CrawlCheckResult> {
    const stop = new AbortController();
    const forward = (): void => stop.abort();
    const runStopAt = options.stopAt?.getTime() ?? Number.POSITIVE_INFINITY;
    const budgetEnd = Date.now() + CRAWL_CHECK_BUDGET_MS;
    const stopAt = Math.min(runStopAt, budgetEnd);
    if (options.signal?.aborted || stopAt <= Date.now()) {
      stop.abort();
    } else {
      options.signal?.addEventListener('abort', forward, { once: true });
    }
    const timer = setTimeout(
      () => stop.abort(),
      Math.max(stopAt - Date.now(), 0),
    );
    const result: CrawlCheckResult = {
      crawlId: null,
      sites: [],
      ended: 'finished',
    };
    /** Whether the check stops now; sets why. */
    const stopped = (): boolean => {
      if (!stop.signal.aborted) {
        return false;
      }
      result.ended = options.signal?.aborted
        ? 'stopped'
        : runStopAt <= budgetEnd
          ? 'stop time reached'
          : 'budget used';
      return true;
    };
    try {
      const sites = BOARD_SITES.filter(
        (site) => process.env[boardSiteSwitch(site)] !== 'true',
      );
      if (stopped() || sites.length === 0) {
        return result;
      }
      let crawlId: string | undefined;
      try {
        const [newest] = await this.crawl.listCrawls({ signal: stop.signal });
        crawlId = newest?.id;
      } catch (error) {
        if (stopped()) {
          return result;
        }
        throw error;
      }
      if (!crawlId) {
        throw new Error('The Common Crawl index lists no crawl');
      }
      result.crawlId = crawlId;
      for (const site of sites) {
        if (stopped()) {
          break;
        }
        const progress = await this.registry.crawlProgress(site);
        if (progress.lastCrawlId === crawlId) {
          result.sites.push({
            site,
            upToDate: true,
            hosts: [],
            slugs: 0,
            added: 0,
            revived: 0,
            finished: true,
          });
          continue;
        }
        result.sites.push(
          await this.reseedSite(site, crawlId, progress.state, stop.signal),
        );
      }
      stopped();
      return result;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', forward);
    }
  }

  /** One site of {@link reseedFromCrawls}. */
  private async reseedSite(
    site: BoardSite,
    crawlId: string,
    stored: unknown,
    signal: AbortSignal,
  ): Promise<CrawlSiteResult> {
    const state = crawlStateOf(stored, crawlId);
    const result: CrawlSiteResult = {
      site,
      upToDate: false,
      hosts: [],
      slugs: 0,
      added: 0,
      revived: 0,
      finished: false,
    };
    const seen = new Set<string>();
    for (const host of BOARD_HOSTS[site]) {
      if (signal.aborted) {
        break;
      }
      const hostResult: CrawlHostResult = {
        host,
        pages: state.hosts[host]?.pages ?? null,
        read: 0,
        unstable: 0,
        failed: 0,
      };
      result.hosts.push(hostResult);
      if (hostDone(state.hosts[host])) {
        continue;
      }
      try {
        const { pages } = await this.crawl.readHost(crawlId, host, {
          signal,
          skipPages: new Set(state.hosts[host]?.agreed),
          onPage: async (page, pageCount) => {
            const progress = hostProgress(state, host, pageCount);
            hostResult.pages = pageCount;
            hostResult.read += 1;
            if (page.error !== undefined) {
              hostResult.failed += 1;
            } else if (!page.stable) {
              hostResult.unstable += 1;
            } else if (!progress.agreed.includes(page.page)) {
              progress.agreed = [...progress.agreed, page.page].sort(
                (a, b) => a - b,
              );
            }
            for (const found of page.slugs) {
              seen.add(boardSlugKey(found.slug));
            }
            const merged = await this.queue.run(async (tx) => {
              const counts = await this.registry.mergeCrawlBoards(
                tx,
                site,
                crawlId,
                page.slugs,
              );
              await this.registry.saveCrawlState(tx, site, state);
              return counts;
            }, signal);
            result.added += merged.added;
            result.revived += merged.revived;
          },
        });
        hostProgress(state, host, pages);
        hostResult.pages = pages;
      } catch (error) {
        if (!(error instanceof JobProviderError)) {
          throw error;
        }
        if (signal.aborted) {
          break;
        }
        // The page count failed: the host is tried again next run.
        hostResult.pages = null;
      }
    }
    result.slugs = seen.size;
    if (signal.aborted) {
      return result;
    }
    result.finished = BOARD_HOSTS[site].every((host) =>
      hostDone(state.hosts[host]),
    );
    await this.queue.run(
      (tx) =>
        result.finished
          ? this.registry.finishCrawl(tx, site, crawlId)
          : this.registry.saveCrawlState(tx, site, state),
      signal,
    );
    return result;
  }

  private async scanSite(site: BoardSite, now: Date): Promise<LinkScanResult> {
    const [state] = await this.prisma.$queryRaw<
      Array<{ link_scan_at: Date | null }>
    >`
      SELECT link_scan_at FROM "user_content"."board_index_sites"
      WHERE site = ${site}
    `;
    const since = state?.link_scan_at
      ? new Date(state.link_scan_at.getTime() - LINK_SCAN_OVERLAP_MS)
      : null;
    // job_postings timestamps are UTC without a time zone. The source
    // condition is the predicate of job_postings_link_scan_idx as written
    // there (literals, in its order), so the planner can use the index.
    // A posting a user pasted is private to them and never names a board.
    const rows = await this.prisma.$queryRaw<LinkRow[]>`
      SELECT url, company, created_at
      FROM "user_content"."job_postings"
      WHERE source NOT IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters')
        AND source <> ${MANUAL_POSTING_SOURCE}
        AND url ~* ${boardUrlPattern(site)}
        ${since ? Prisma.sql`AND updated_at > ${since}::timestamptz AT TIME ZONE 'UTC'` : Prisma.empty}
      ORDER BY updated_at DESC, id
    `;

    // The most recently updated posting names a board; the newest one
    // stored decides whether a retired board comes back.
    const found = new Map<string, { board: NewBoard; foundAt: Date }>();
    for (const row of rows) {
      const ref = boardRefFromUrl(row.url);
      if (ref?.site !== site) {
        continue;
      }
      const key = boardSlugKey(ref.slug);
      const seen = found.get(key);
      if (seen) {
        if (row.created_at > seen.foundAt) {
          seen.foundAt = row.created_at;
        }
        continue;
      }
      const company = row.company.trim();
      found.set(key, {
        board: {
          slug: ref.slug,
          origin: 'link',
          companyName: company || boardDisplayName(ref.slug),
          companyNameSource: company ? 'link' : 'slug',
        },
        foundAt: row.created_at,
      });
    }

    return this.lease.guardedTransaction(async (tx) => {
      const added = await this.registry.addBoards(
        tx,
        site,
        [...found.values()].map((entry) => entry.board),
      );
      const revived = await this.registry.reviveRetired(
        tx,
        site,
        [...found.entries()].map(([slugKey, entry]) => ({
          slugKey,
          foundAt: entry.foundAt,
        })),
      );
      await tx.$executeRaw`
        INSERT INTO "user_content"."board_index_sites" (site, link_scan_at, updated_at)
        VALUES (${site}, ${now}::timestamptz, now() AT TIME ZONE 'UTC')
        ON CONFLICT (site) DO UPDATE SET
          link_scan_at = EXCLUDED.link_scan_at,
          updated_at = EXCLUDED.updated_at
      `;
      return { site, postings: rows.length, added, revived };
    });
  }
}
