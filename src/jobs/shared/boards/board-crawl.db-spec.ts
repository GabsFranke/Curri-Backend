/**
 * Real-database checks of the Common Crawl re-seed
 * ({@link BoardDiscoveryService.reseedFromCrawls}) through the real client
 * logic (two reads that agree, slugs from CDX lines) over an index that
 * answers from hand-made pages: new boards inserted, a cased slug merged
 * onto a lowercase key and a cased key kept, missing and retired boards
 * revived once per crawl, an unstable page read again on the next run
 * with `last_crawl_id` moving only once every page agreed, and a site
 * switched off not crawled.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/boards --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board and site row it writes belongs to site names of its own,
 * and its lease row to a name of its own; all are deleted afterwards.
 * Nothing is asked of Common Crawl.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { PrismaService } from '../../../database/prisma.service';
import { BackgroundLeaseService } from './background-lease.service';
import { BoardDiscoveryService } from './board-discovery.service';
import { BoardRegistryService, type NewBoard } from './board-registry.service';
import { BOARD_SITES, type BoardSite } from './board-sites';
import { BoardWriteQueue } from './board-write-queue';
import { CommonCrawlClient } from './common-crawl.client';

jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

const DB_URL = process.env.JOBS_BOARDS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARDS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
/** Every site name this file writes starts with it. */
const SITE_PREFIX = `zz-crawl-test-${RUN}`;
const LEASE_NAME = `board-crawl-test-${RUN}`;
const CRAWL = 'CC-MAIN-2026-39';
const OLDER_CRAWL = 'CC-MAIN-2026-34';
const SWITCHES = BOARD_SITES.map(
  (site) => `JOBS_${site.toUpperCase()}_DISABLED`,
);

/** An index page body: one CDX line per URL, as the index writes them. */
function page(...urls: string[]): string {
  return urls.map((url) => `{"url": "${url}", "status": "200"}\n`).join('');
}

/** A lease service on its own row. */
class TestLease extends BackgroundLeaseService {
  protected readonly leaseName = LEASE_NAME;
}

/** A registry writing each site's rows under a site name of one check. */
class CheckRegistry extends BoardRegistryService {
  constructor(
    prisma: PrismaService,
    private readonly tag: string,
  ) {
    super(prisma);
  }

  protected rowSite(site: BoardSite): string {
    return `${SITE_PREFIX}-${this.tag}-${site}`;
  }
}

/**
 * The index of one check: the crawls it lists and, per host, its pages,
 * each the bodies of its reads in turn (the last one repeats). A host
 * without pages has none. Every request is recorded.
 */
class FakeIndex extends CommonCrawlClient {
  crawls = [OLDER_CRAWL, CRAWL];
  readonly hosts = new Map<string, string[][]>();
  readonly asked: string[] = [];

  protected fetch(
    path: string,
    params: Record<string, string>,
  ): Promise<unknown> {
    if (path === '/collinfo.json') {
      this.asked.push('collinfo');
      return Promise.resolve(
        this.crawls.map((id) => ({ id, name: id, 'cdx-api': '' })),
      );
    }
    const host = params.url.replace(/\/\*$/, '');
    const pages = this.hosts.get(host) ?? [];
    if (params.showNumPages === 'true') {
      this.asked.push(`${host} count`);
      return Promise.resolve({ pages: pages.length });
    }
    const index = Number(params.page);
    this.asked.push(`${host} ${index}`);
    const reads = pages[index];
    return Promise.resolve(reads.length > 1 ? reads.shift() : reads[0]);
  }
}

interface BoardRow {
  slug: string;
  slug_key: string;
  status: string;
  origin: string;
  company_name: string | null;
  company_name_source: string | null;
  captures: number | null;
  crawl_id: string | null;
  next_refresh_at: Date | null;
  consecutive_missing: number;
}

describe('Common Crawl re-seed on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const asService = prisma as unknown as PrismaService;
  const lease = new TestLease(asService);
  const savedSwitches = SWITCHES.map((name) => process.env[name]);

  /** A discovery service of one check, over its own site names and index. */
  function check(tag: string) {
    const registry = new CheckRegistry(asService, tag);
    const index = new FakeIndex();
    const discovery = new BoardDiscoveryService(
      asService,
      lease,
      registry,
      new BoardWriteQueue(lease),
      index,
    );
    const siteName = (site: BoardSite) => `${SITE_PREFIX}-${tag}-${site}`;
    async function boards(site: BoardSite): Promise<BoardRow[]> {
      return prisma.$queryRaw<BoardRow[]>`
        SELECT slug, slug_key, status, origin, company_name,
               company_name_source, captures, crawl_id, next_refresh_at,
               consecutive_missing
        FROM "user_content"."company_boards"
        WHERE site = ${siteName(site)}
        ORDER BY slug_key
      `;
    }
    async function siteRow(
      site: BoardSite,
    ): Promise<
      { last_crawl_id: string | null; crawl_state: unknown } | undefined
    > {
      const [row] = await prisma.$queryRaw<
        Array<{ last_crawl_id: string | null; crawl_state: unknown }>
      >`
        SELECT last_crawl_id, crawl_state FROM "user_content"."board_index_sites"
        WHERE site = ${siteName(site)}
      `;
      return row;
    }
    function add(site: BoardSite, list: NewBoard[]): Promise<number> {
      return prisma.$transaction((tx) => registry.addBoards(tx, site, list));
    }
    async function setStatus(
      site: BoardSite,
      slugKey: string,
      status: string,
    ): Promise<void> {
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards"
        SET status = ${status}, consecutive_missing = 3,
            next_refresh_at = now() + interval '30 days'
        WHERE site = ${siteName(site)} AND slug_key = ${slugKey}
      `;
    }
    return { discovery, index, boards, siteRow, add, setStatus };
  }

  beforeAll(async () => {
    expect(await lease.acquire(`crawl-${RUN}`)).not.toBeNull();
  });

  beforeEach(() => {
    SWITCHES.forEach((name) => delete process.env[name]);
  });

  afterEach(() => {
    SWITCHES.forEach((name, index) => {
      if (savedSwitches[index] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = savedSwitches[index];
      }
    });
  });

  afterAll(async () => {
    await lease.release();
    const sites = `${SITE_PREFIX}-%`;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."company_boards" WHERE site LIKE ${sites}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."board_index_sites" WHERE site LIKE ${sites}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."background_leases" WHERE name = ${LEASE_NAME}
    `;
    await prisma.$disconnect();
  });

  it('inserts the new boards pending, with their case, captures and crawl, and finishes the crawl', async () => {
    const { discovery, index, boards, siteRow } = check('new');
    const body = page(
      'https://job-boards.greenhouse.io/GitLab/jobs/1',
      'https://job-boards.greenhouse.io/GitLab/jobs/2',
      'https://job-boards.greenhouse.io/canonical/jobs/3',
      'https://job-boards.greenhouse.io/embed/job_board',
    );
    index.hosts.set('job-boards.greenhouse.io', [[body]]);
    index.hosts.set('jobs.eu.lever.co', [
      [page('https://jobs.eu.lever.co/Kraken/1')],
    ]);

    const result = await discovery.reseedFromCrawls();

    expect(result.crawlId).toBe(CRAWL);
    expect(result.ended).toBe('finished');
    const greenhouse = result.sites.find((site) => site.site === 'greenhouse');
    expect(greenhouse).toEqual({
      site: 'greenhouse',
      upToDate: false,
      hosts: [
        {
          host: 'job-boards.greenhouse.io',
          pages: 1,
          read: 1,
          unstable: 0,
          failed: 0,
        },
        {
          host: 'boards.greenhouse.io',
          pages: 0,
          read: 0,
          unstable: 0,
          failed: 0,
        },
      ],
      slugs: 2,
      added: 2,
      revived: 0,
      finished: true,
    });
    expect(await boards('greenhouse')).toEqual([
      expect.objectContaining({
        slug: 'canonical',
        slug_key: 'canonical',
        status: 'pending',
        origin: 'crawl',
        company_name: 'Canonical',
        company_name_source: 'slug',
        captures: 1,
        crawl_id: CRAWL,
        next_refresh_at: null,
      }),
      expect.objectContaining({
        slug: 'GitLab',
        slug_key: 'gitlab',
        status: 'pending',
        origin: 'crawl',
        company_name: 'GitLab',
        captures: 2,
        crawl_id: CRAWL,
      }),
    ]);
    expect(await boards('lever')).toEqual([
      expect.objectContaining({ slug: 'eu:Kraken', slug_key: 'eu:kraken' }),
    ]);
    for (const site of BOARD_SITES) {
      expect(await siteRow(site)).toEqual({
        last_crawl_id: CRAWL,
        crawl_state: {},
      });
    }
  });

  it('merges a cased slug onto a lowercase key and keeps a cased key', async () => {
    const { discovery, index, boards, add } = check('case');
    await add('ashby', [
      {
        slug: 'linear',
        origin: 'crawl',
        companyName: 'Linear',
        companyNameSource: 'slug',
        captures: 9,
        crawlId: OLDER_CRAWL,
      },
      {
        slug: 'OpenAI',
        origin: 'link',
        companyName: 'OpenAI',
        companyNameSource: 'link',
      },
    ]);
    index.hosts.set('jobs.ashbyhq.com', [
      [
        page(
          'https://jobs.ashbyhq.com/Linear/a',
          'https://jobs.ashbyhq.com/openai/b',
          'https://jobs.ashbyhq.com/openai/c',
        ),
      ],
    ]);

    const result = await discovery.reseedFromCrawls();

    expect(result.sites.find((site) => site.site === 'ashby')).toMatchObject({
      slugs: 2,
      added: 0,
      revived: 0,
      finished: true,
    });
    expect(await boards('ashby')).toEqual([
      expect.objectContaining({
        slug: 'Linear',
        slug_key: 'linear',
        origin: 'crawl',
        company_name: 'Linear',
        captures: 9,
        crawl_id: CRAWL,
      }),
      expect.objectContaining({
        slug: 'OpenAI',
        slug_key: 'openai',
        origin: 'link',
        captures: 2,
        crawl_id: CRAWL,
      }),
    ]);
  });

  it('revives missing and retired boards once per crawl, and leaves the others', async () => {
    const { discovery, index, boards, add, setStatus } = check('revive');
    const board = (slug: string, crawlId?: string): NewBoard => ({
      slug,
      origin: 'crawl',
      companyName: slug,
      companyNameSource: 'slug',
      captures: 1,
      crawlId: crawlId ?? OLDER_CRAWL,
    });
    await add('smartrecruiters', [
      board('gone'),
      board('lost'),
      board('alive'),
      board('seen', CRAWL),
    ]);
    await setStatus('smartrecruiters', 'gone', 'retired');
    await setStatus('smartrecruiters', 'lost', 'missing');
    await setStatus('smartrecruiters', 'alive', 'active');
    // Already named by this crawl: a re-read of it brings nothing back.
    await setStatus('smartrecruiters', 'seen', 'retired');
    index.hosts.set('jobs.smartrecruiters.com', [
      [
        page(
          'https://jobs.smartrecruiters.com/gone/1',
          'https://jobs.smartrecruiters.com/lost/1',
          'https://jobs.smartrecruiters.com/alive/1',
          'https://jobs.smartrecruiters.com/seen/1',
        ),
      ],
    ]);

    const result = await discovery.reseedFromCrawls();

    expect(
      result.sites.find((site) => site.site === 'smartrecruiters'),
    ).toMatchObject({ slugs: 4, added: 0, revived: 2 });
    const rows = new Map(
      (await boards('smartrecruiters')).map((row) => [row.slug, row]),
    );
    for (const slug of ['gone', 'lost']) {
      expect(rows.get(slug)).toMatchObject({
        status: 'pending',
        next_refresh_at: null,
        consecutive_missing: 0,
        crawl_id: CRAWL,
      });
    }
    expect(rows.get('alive')).toMatchObject({
      status: 'active',
      consecutive_missing: 3,
      crawl_id: CRAWL,
    });
    expect(rows.get('seen')).toMatchObject({
      status: 'retired',
      consecutive_missing: 3,
    });
  });

  it('reads an unstable page again on the next run, and moves last_crawl_id only once every page agreed', async () => {
    const { discovery, index, boards, siteRow } = check('unstable');
    const stable = page('https://jobs.ashbyhq.com/alpha/1');
    index.hosts.set('jobs.ashbyhq.com', [
      [stable],
      [
        page('https://jobs.ashbyhq.com/beta/1'),
        page(
          'https://jobs.ashbyhq.com/beta/1',
          'https://jobs.ashbyhq.com/gamma/1',
        ),
        page(
          'https://jobs.ashbyhq.com/beta/1',
          'https://jobs.ashbyhq.com/gamma/1',
          'https://jobs.ashbyhq.com/delta/1',
        ),
        page(
          'https://jobs.ashbyhq.com/beta/1',
          'https://jobs.ashbyhq.com/gamma/1',
          'https://jobs.ashbyhq.com/delta/1',
          'https://jobs.ashbyhq.com/epsilon/1',
        ),
        page(
          'https://jobs.ashbyhq.com/beta/1',
          'https://jobs.ashbyhq.com/gamma/1',
          'https://jobs.ashbyhq.com/delta/1',
          'https://jobs.ashbyhq.com/epsilon/1',
        ),
      ],
    ]);

    const first = await discovery.reseedFromCrawls();

    expect(first.sites.find((site) => site.site === 'ashby')).toMatchObject({
      hosts: [
        { host: 'jobs.ashbyhq.com', pages: 2, read: 2, unstable: 1, failed: 0 },
      ],
      added: 5,
      finished: false,
    });
    // The unstable page keeps the slugs of its four reads.
    expect((await boards('ashby')).map((row) => row.slug)).toEqual([
      'alpha',
      'beta',
      'delta',
      'epsilon',
      'gamma',
    ]);
    expect(await siteRow('ashby')).toEqual({
      last_crawl_id: null,
      crawl_state: {
        crawlId: CRAWL,
        hosts: { 'jobs.ashbyhq.com': { pages: 2, agreed: [0] } },
      },
    });
    expect(await siteRow('greenhouse')).toEqual({
      last_crawl_id: CRAWL,
      crawl_state: {},
    });

    index.asked.length = 0;
    const second = await discovery.reseedFromCrawls();

    // Only the page that never agreed is read again; it now agrees.
    expect(index.asked).toEqual([
      'collinfo',
      'jobs.ashbyhq.com count',
      'jobs.ashbyhq.com 1',
      'jobs.ashbyhq.com 1',
    ]);
    expect(second.sites.find((site) => site.site === 'ashby')).toMatchObject({
      hosts: [
        { host: 'jobs.ashbyhq.com', pages: 2, read: 1, unstable: 0, failed: 0 },
      ],
      added: 0,
      finished: true,
    });
    expect(await siteRow('ashby')).toEqual({
      last_crawl_id: CRAWL,
      crawl_state: {},
    });

    index.asked.length = 0;
    const third = await discovery.reseedFromCrawls();

    expect(index.asked).toEqual(['collinfo']);
    expect(third.sites.every((site) => site.upToDate)).toBe(true);
  });

  it('starts over when a newer crawl comes out before the last one was read in full', async () => {
    const { discovery, index, siteRow } = check('newer');
    const acme = 'https://jobs.lever.co/acme/1';
    const bolt = 'https://jobs.lever.co/bolt/1';
    const core = 'https://jobs.lever.co/core/1';
    const dune = 'https://jobs.lever.co/dune/1';
    /** Four reads of a page that never agree. */
    const unstable = (): string[] => [
      page(acme),
      page(acme, bolt),
      page(acme, bolt, core),
      page(acme, bolt, core, dune),
    ];
    const leverAsked = (): string[] =>
      index.asked.filter((asked) => asked.startsWith('jobs.lever.co '));
    // The older crawl: page 0 agrees, page 1 never does.
    index.hosts.set('jobs.lever.co', [[page(acme)], unstable()]);
    index.crawls = [OLDER_CRAWL];
    await discovery.reseedFromCrawls();
    expect(await siteRow('lever')).toEqual({
      last_crawl_id: null,
      crawl_state: {
        crawlId: OLDER_CRAWL,
        hosts: {
          'jobs.lever.co': { pages: 2, agreed: [0] },
          'jobs.eu.lever.co': { pages: 0, agreed: [] },
        },
      },
    });

    // The newer crawl: page 0 never agrees, page 1 does.
    index.hosts.set('jobs.lever.co', [unstable(), [page(bolt)]]);
    index.crawls = [OLDER_CRAWL, CRAWL];
    index.asked.length = 0;
    await discovery.reseedFromCrawls();

    // The page agreed in the older crawl is read again under the newer one.
    expect(leverAsked()).toEqual([
      'jobs.lever.co count',
      'jobs.lever.co 0',
      'jobs.lever.co 0',
      'jobs.lever.co 0',
      'jobs.lever.co 0',
      'jobs.lever.co 1',
      'jobs.lever.co 1',
    ]);
    // The older crawl's agreed list is gone: only the newer crawl's page.
    expect(await siteRow('lever')).toEqual({
      last_crawl_id: null,
      crawl_state: {
        crawlId: CRAWL,
        hosts: {
          'jobs.lever.co': { pages: 2, agreed: [1] },
          'jobs.eu.lever.co': { pages: 0, agreed: [] },
        },
      },
    });
  });

  it('does not crawl a site switched off', async () => {
    process.env.JOBS_LEVER_DISABLED = 'true';
    const { discovery, index, boards, siteRow } = check('off');
    index.hosts.set('jobs.lever.co', [[page('https://jobs.lever.co/a/1')]]);

    const result = await discovery.reseedFromCrawls();

    expect(result.sites.map((site) => site.site)).toEqual([
      'greenhouse',
      'ashby',
      'smartrecruiters',
    ]);
    expect(index.asked.some((asked) => asked.includes('lever'))).toBe(false);
    expect(await boards('lever')).toEqual([]);
    expect(await siteRow('lever')).toBeUndefined();
  });

  it('asks the index nothing with every site switched off', async () => {
    SWITCHES.forEach((name) => (process.env[name] = 'true'));
    const { discovery, index, siteRow } = check('all-off');
    index.hosts.set('jobs.lever.co', [[page('https://jobs.lever.co/a/1')]]);

    const result = await discovery.reseedFromCrawls();

    expect(index.asked).toEqual([]);
    expect(result).toEqual({ crawlId: null, sites: [], ended: 'finished' });
    for (const site of BOARD_SITES) {
      expect(await siteRow(site)).toBeUndefined();
    }
  });

  it('reads and writes nothing once the stop time has passed', async () => {
    const { discovery, index, siteRow } = check('stop');
    index.hosts.set('jobs.ashbyhq.com', [
      [page('https://jobs.ashbyhq.com/a/1')],
    ]);

    const result = await discovery.reseedFromCrawls({
      stopAt: new Date(Date.now() - 1),
    });

    expect(result).toEqual({
      crawlId: null,
      sites: [],
      ended: 'stop time reached',
    });
    expect(await siteRow('ashby')).toBeUndefined();
  });
});
