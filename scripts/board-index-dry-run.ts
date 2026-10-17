/**
 * Board index dry run (the lead only): reads the boards named, live, into
 * the throwaway 5899 database, through the job's own readers, clients and
 * store, and prints per board its status, jobs, the share posted within
 * the max posting age, descriptions fetched, requests, bytes, time and the
 * process's peak RSS. The `GitLab` and `Linear` pairs below tell whether
 * those sites care about the case of a board name. Then, for each site
 * named, it searches that site's index for "software engineer" with
 * `{country: 'AR'}` and with `{remote: true}`, whatever the site's warm
 * state, and prints the hits and the first 3 titles and companies.
 *
 *   DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx ts-node scripts/board-index-dry-run.ts \
 *       greenhouse:gitlab greenhouse:GitLab greenhouse:canonical \
 *       ashby:linear ashby:Linear ashby:openai lever:spotify \
 *       smartrecruiters:endava smartrecruiters:boschgroup \
 *       --lists-only=smartrecruiters:boschgroup greenhouse:curri-no-such-board
 *
 * Arguments: `site:slug` (a Lever EU board is `lever:eu:<slug>`), read in
 * the order given with the slug's case as written; `--lists-only=site:slug`
 * (comma-separated, may repeat) reads those boards' lists without fetching
 * descriptions.
 *
 * `--crawl=<CRAWL-ID or latest> --host=<board host>` reads that host's
 * pages of that crawl (`latest`: the newest one the index lists) with the
 * job's Common Crawl client, and prints per page the line count of each
 * read, whether two of them agreed, and the slugs found; then the slugs
 * in all and how many of them `company_boards` does not hold yet. It
 * writes nothing and takes no lease. Board arguments are optional with
 * `--crawl`; when both are given the crawl is read first:
 *
 *   DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx ts-node scripts/board-index-dry-run.ts --crawl=CC-MAIN-2026-39 --host=jobs.lever.co
 *
 * It refuses to run unless `DATABASE_URL` is set in the shell and points
 * at port 5899, and prints only that port. To read boards it takes the
 * board index lease like the job (another run holding it stops it) and
 * releases it at the end; Ctrl-C stops the read in flight.
 */
import { randomUUID } from 'crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaService } from '../src/database/prisma.service';
import { startHeartbeat } from '../src/jobs/dashboard/runs/run-lease';
import {
  BOARD_JOB_STOP_AFTER_MS,
  BackgroundLeaseService,
} from '../src/jobs/shared/boards/background-lease.service';
import { BoardIndexJobModule } from '../src/jobs/shared/boards/board-index-job.module';
import { BoardIndexSearchService } from '../src/jobs/shared/boards/board-index-search.service';
import {
  type BoardRefreshReport,
  BoardRefresher,
  formatDuration,
} from '../src/jobs/shared/boards/board-refresher.service';
import {
  BOARD_HOSTS,
  BOARD_SITES,
  type BoardSite,
} from '../src/jobs/shared/boards/board-sites';
import { boardSlugKey } from '../src/jobs/shared/boards/board-url.util';
import { CommonCrawlClient } from '../src/jobs/shared/boards/common-crawl.client';
import type { JobListing, SearchQuery } from '../src/jobs/types/job.types';
import { LoggerService } from '../src/logger/logger.service';

/** The only database port this script writes to. */
const TEST_DATABASE_PORT = '5899';

interface DryRunArgs {
  boards: Array<{ site: BoardSite; slug: string }>;
  listsOnly: Set<string>;
  /** `--crawl`: a crawl id, or `latest`. */
  crawl?: string;
  /** `--host`: the board host whose crawl pages are read. */
  host?: string;
}

/** A crawl id the index serves, as `--crawl` takes it. */
const CRAWL_ID = /^CC-MAIN-\d{4}-\d{2}$/;

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The port of `DATABASE_URL`; refuses anything but 5899. */
function testDatabasePort(): string {
  const raw = process.env.DATABASE_URL;
  if (!raw) {
    throw new Error(
      `Set DATABASE_URL in the shell to the throwaway database on port ${TEST_DATABASE_PORT}`,
    );
  }
  let port: string;
  try {
    port = new URL(raw).port;
  } catch {
    throw new Error('DATABASE_URL is not a URL');
  }
  if (port !== TEST_DATABASE_PORT) {
    throw new Error(
      `Refusing to run: DATABASE_URL is on port ${port || '(default)'}, not ${TEST_DATABASE_PORT}`,
    );
  }
  return port;
}

/** `site:slug` as a board to read. */
function boardArg(arg: string): { site: BoardSite; slug: string } {
  const colon = arg.indexOf(':');
  const site = arg.slice(0, colon) as BoardSite;
  const slug = arg.slice(colon + 1).trim();
  if (colon < 0 || !BOARD_SITES.includes(site) || !slug) {
    throw new Error(
      `"${arg}" is not site:slug (sites: ${BOARD_SITES.join(', ')})`,
    );
  }
  return { site, slug };
}

function parseArgs(argv: readonly string[]): DryRunArgs {
  const args: DryRunArgs = { boards: [], listsOnly: new Set() };
  for (const arg of argv) {
    if (arg.startsWith('--lists-only=')) {
      for (const item of arg.slice('--lists-only='.length).split(',')) {
        const { site, slug } = boardArg(item.trim());
        args.listsOnly.add(`${site}:${slug.toLowerCase()}`);
      }
    } else if (arg.startsWith('--crawl=')) {
      args.crawl = arg.slice('--crawl='.length).trim();
    } else if (arg.startsWith('--host=')) {
      args.host = arg.slice('--host='.length).trim();
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`);
    } else {
      args.boards.push(boardArg(arg));
    }
  }
  if ((args.crawl === undefined) !== (args.host === undefined)) {
    throw new Error('--crawl and --host go together');
  }
  if (
    args.crawl !== undefined &&
    args.crawl !== 'latest' &&
    !CRAWL_ID.test(args.crawl)
  ) {
    throw new Error(
      `--crawl=${args.crawl} is neither CC-MAIN-YYYY-WW nor latest`,
    );
  }
  const hosts = BOARD_SITES.flatMap((site) => BOARD_HOSTS[site]);
  if (args.host !== undefined && !hosts.includes(args.host)) {
    throw new Error(
      `--host=${args.host} is not a board host (hosts: ${hosts.join(', ')})`,
    );
  }
  if (args.boards.length === 0 && args.crawl === undefined) {
    throw new Error(
      'Name at least one board as site:slug, or --crawl and --host',
    );
  }
  return args;
}

/**
 * Reads `host`'s pages of `crawl` (an id, or `latest`) and prints them as
 * described in the header; writes nothing.
 */
async function readCrawl(
  client: CommonCrawlClient,
  prisma: PrismaService,
  crawl: string,
  host: string,
  signal: AbortSignal,
): Promise<void> {
  const crawlId =
    crawl === 'latest' ? (await client.listCrawls({ signal }))[0]?.id : crawl;
  if (!crawlId) {
    throw new Error('The Common Crawl index lists no crawl');
  }
  const site = BOARD_SITES.find((candidate) =>
    BOARD_HOSTS[candidate].includes(host),
  );
  print(`Common Crawl ${crawlId}, ${host} (${site})`);
  // Slug key to slug, a cased slug over its lowercase form.
  const found = new Map<string, string>();
  const read = await client.readHost(crawlId, host, {
    signal,
    onPage: (page, pages) => {
      print(
        [
          `page ${page.page + 1} of ${pages}`,
          `reads ${page.reads.join(', ') || 'none'} lines`,
          page.stable ? 'stable' : 'unstable',
          ...(page.error ? [`failed: ${page.error}`] : []),
          `${page.slugs.length} slugs`,
        ].join('  '),
      );
      print(`  ${page.slugs.map((slug) => slug.slug).join(', ')}`);
      for (const { slug } of page.slugs) {
        const key = boardSlugKey(slug);
        if (!found.has(key) || found.get(key) === key) {
          found.set(key, slug);
        }
      }
    },
  });
  const keys = [...found.keys()];
  const [known] = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT count(*)::int AS count FROM "user_content"."company_boards"
    WHERE site = ${site} AND slug_key = ANY(${keys}::text[])
  `;
  print(
    `${host}: ${read.pages} pages, ${read.read.length} read, ${keys.length} slugs, ${keys.length - (known?.count ?? 0)} not in company_boards`,
  );
}

/** The searches made of each named site's index after the reads. */
const DRY_RUN_SEARCHES: readonly SearchQuery[] = [
  { query: 'software engineer', filters: { country: 'AR' } },
  { query: 'software engineer', filters: { remote: true } },
];

/**
 * Every hit of each {@link DRY_RUN_SEARCHES} in `site`'s index (all its
 * pages), whatever the site's warm state, as printable lines.
 */
async function searchLines(
  index: BoardIndexSearchService,
  site: BoardSite,
): Promise<string[]> {
  const lines: string[] = [];
  for (const query of DRY_RUN_SEARCHES) {
    const hits: JobListing[] = [];
    for (let page = 1; ; page += 1) {
      const found = await index.searchPage(site, query, {
        page,
        dryRunIgnoresWarmState: true,
      });
      hits.push(...(found?.listings ?? []));
      if (!found?.hasMore) {
        break;
      }
    }
    const filter = query.filters?.country
      ? `country ${query.filters.country}`
      : 'remote';
    lines.push(
      `${site} index search "${query.query}" (${filter}): ${hits.length} hits`,
      ...hits.slice(0, 3).map((hit) => `  ${hit.title}  (${hit.company})`),
    );
  }
  return lines;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(2)} MB`;
}

function reportLine(report: BoardRefreshReport, listsOnly: boolean): string {
  const share =
    report.jobs > 0 ? Math.round((100 * report.recent) / report.jobs) : 0;
  return [
    `${report.site}:${report.slug}`,
    `status ${report.status}`,
    `jobs ${report.jobs}`,
    `recent ${share}% (${report.recent})`,
    listsOnly ? 'descriptions skipped' : `descriptions ${report.descriptions}`,
    `requests ${report.requests}`,
    megabytes(report.bytes),
    formatDuration(report.ms),
    `peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`,
    ...(report.error ? [`error: ${report.error}`] : []),
  ].join('  ');
}

async function main(): Promise<number> {
  const port = testDatabasePort();
  const args = parseArgs(process.argv.slice(2));
  print(`Board index dry run against the database on port ${port}`);

  const app = await NestFactory.createApplicationContext(BoardIndexJobModule, {
    bufferLogs: true,
    abortOnError: false,
  });
  app.useLogger(new LoggerService('BoardIndexDryRun'));
  const lease = app.get(BackgroundLeaseService);
  const refresher = app.get(BoardRefresher);
  // The index search of the web service, built here: the job's module
  // does not provide it.
  const index = new BoardIndexSearchService(app.get(PrismaService));
  const stop = new AbortController();
  const onInterrupt = (): void => stop.abort();
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onInterrupt);
  const done = async (): Promise<void> => {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onInterrupt);
    await app.close();
  };
  if (args.crawl !== undefined && args.host !== undefined) {
    try {
      await readCrawl(
        app.get(CommonCrawlClient),
        app.get(PrismaService),
        args.crawl,
        args.host,
        stop.signal,
      );
    } catch (error) {
      await done();
      throw error;
    }
  }
  if (args.boards.length === 0 || stop.signal.aborted) {
    await done();
    return 0;
  }
  const grant = await lease.acquire(`dry-run-${randomUUID()}`);
  if (!grant) {
    print('The board index lease is held by another run; try again later');
    await app.close();
    return 1;
  }
  const heartbeat = startHeartbeat(() => lease.renew(), {
    onLost: () => {
      print('The board index lease was lost; stopping');
      stop.abort();
    },
  });
  try {
    for (const { site, slug } of args.boards) {
      if (stop.signal.aborted) {
        break;
      }
      const listsOnly = args.listsOnly.has(`${site}:${slug.toLowerCase()}`);
      const report = await refresher.refreshBoard(site, slug, {
        stopAt: new Date(Date.now() + BOARD_JOB_STOP_AFTER_MS),
        signal: stop.signal,
        listsOnly,
      });
      print(reportLine(report, listsOnly));
    }
    for (const site of [...new Set(args.boards.map((board) => board.site))]) {
      if (stop.signal.aborted) {
        break;
      }
      for (const line of await searchLines(index, site)) {
        print(line);
      }
    }
    return 0;
  } finally {
    heartbeat.stop();
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onInterrupt);
    await lease.release();
    await app.close();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(
      `Board index dry run failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  },
);
