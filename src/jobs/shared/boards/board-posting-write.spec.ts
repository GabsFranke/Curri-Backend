import { readFileSync } from 'fs';
import { join } from 'path';
import { usdConverter } from '../currency/usd-converter';
import { jobContentHash } from '../postings/content-hash.util';
import { listingToPostingData } from '../postings/posting.mapper';
import { smartRecruitersPostingDetail } from '../providers/ats/smartrecruiters.mapping';
import { matchWordSet } from '../providers/feed-search.util';
import { boardJobListing } from './board-index-search.service';
import type { BoardSearchRow } from './board-index.query';
import { type BoardJobRow, boardJobRow } from './board-job-row';
import { boardPostingWrite } from './board-posting-write';
import type { BoardSite } from './board-sites';
import { AshbyReader } from './readers/ashby.reader';
import type { BoardIndexClients } from './readers/board-index-clients';
import type { BoardJobInput, BoardRead } from './readers/board-reader';
import { GreenhouseReader } from './readers/greenhouse.reader';
import { LeverReader } from './readers/lever.reader';
import { SmartRecruitersReader } from './readers/smartrecruiters.reader';

jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

const NOW = new Date('2026-10-15T09:00:00.000Z');
const TO_USD = usdConverter(
  new Map([
    ['USD', 1],
    ['EUR', 1.17],
    ['GBP', 1.34],
    ['CAD', 0.73],
    ['AUD', 0.66],
    ['INR', 0.012],
  ]),
);

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      join(__dirname, '..', 'providers', 'fixtures', `${name}.json`),
      'utf8',
    ),
  ) as T;
}

/** A read of `slug` by `reader`, its client answering `answer` to every call. */
async function readWith(
  build: (clients: BoardIndexClients) => {
    readBoard: GreenhouseReader['readBoard'];
  },
  slug: string,
  answer: unknown,
): Promise<BoardRead> {
  const client = { get: jest.fn().mockResolvedValue(answer) };
  const clients = {
    greenhouse: client,
    lever: client,
    leverEu: client,
    ashby: client,
    smartrecruiters: client,
    usage: {
      greenhouse: { requests: 0, bytes: 0 },
      lever: { requests: 0, bytes: 0 },
      ashby: { requests: 0, bytes: 0 },
      smartrecruiters: { requests: 0, bytes: 0 },
    },
  } as unknown as BoardIndexClients;
  return build(clients).readBoard(
    { id: 'board-1', slug, status: 'active' },
    new Map(),
  );
}

/**
 * Today's path of a described job: its `board_jobs` row through the
 * database (JSON values), the search's listing of that row, then the
 * search's upsert of the listing.
 */
function todayPosting(
  site: BoardSite,
  slug: string,
  boardCompany: string | null,
  input: BoardJobInput,
) {
  const row = JSON.parse(JSON.stringify(boardJobRow(input))) as BoardJobRow;
  const searchRow: BoardSearchRow = {
    id: 'board-job-1',
    external_id: row.external_id,
    title: row.title,
    company: row.company,
    url: row.url,
    location: row.location,
    is_remote: row.is_remote,
    remote_scope: row.remote_scope,
    location_restrictions: row.location_restrictions,
    country: row.country,
    posted_at: row.posted_at === null ? null : new Date(row.posted_at),
    details: row.details,
    description: row.description!,
    board_company: boardCompany,
    slug,
  };
  return listingToPostingData(boardJobListing(site, searchRow), NOW, TO_USD);
}

/** Compares every described job of `read` on both paths; returns how many. */
function expectParity(
  site: BoardSite,
  slug: string,
  boardCompany: string | null,
  read: BoardRead,
): number {
  let compared = 0;
  for (const input of read.jobs) {
    if (input.description === null) {
      continue;
    }
    const written = boardPostingWrite(
      input,
      { site, slug, companyName: boardCompany },
      TO_USD,
      NOW,
    );

    expect(written?.posting).toEqual(
      todayPosting(site, slug, boardCompany, input),
    );
    compared += 1;
  }
  return compared;
}

describe('boardPostingWrite', () => {
  describe("equals today's path (board row, search listing, upsert) column by column", () => {
    it('Greenhouse', async () => {
      const read = await readWith(
        (clients) => new GreenhouseReader(clients),
        'gitlab',
        fixture('greenhouse-gitlab-content'),
      );

      expect(
        expectParity('greenhouse', 'gitlab', 'GitLab', read),
      ).toBeGreaterThan(200);
      expect(expectParity('greenhouse', 'gitlab', null, read)).toBeGreaterThan(
        200,
      );
    });

    it('Lever', async () => {
      const read = await readWith(
        (clients) => new LeverReader(clients),
        'spotify',
        fixture('lever-spotify'),
      );

      expect(expectParity('lever', 'spotify', 'Spotify', read)).toBe(
        read.jobs.length,
      );
      expect(read.jobs.length).toBeGreaterThan(0);
    });

    it('Ashby', async () => {
      const read = await readWith(
        (clients) => new AshbyReader(clients),
        'posthog',
        fixture('ashby-posthog'),
      );

      expect(expectParity('ashby', 'posthog', 'PostHog', read)).toBe(
        read.jobs.length,
      );
      expect(read.jobs.length).toBeGreaterThan(0);
    });

    it('SmartRecruiters, with the text of a detail', async () => {
      const read = await readWith(
        (clients) => new SmartRecruitersReader(clients),
        'ServiceNow',
        fixture('smartrecruiters-servicenow-all'),
      );
      const detail = smartRecruitersPostingDetail(
        fixture<unknown>('smartrecruiters-servicenow-posting'),
      )!;
      const described: BoardRead = {
        ...read,
        jobs: read.jobs.map((job) => ({
          ...job,
          description: detail.description,
          listing: { ...job.listing, url: detail.url ?? job.listing.url },
        })),
      };

      expect(
        expectParity('smartrecruiters', 'ServiceNow', 'ServiceNow', described),
      ).toBe(read.jobs.length);
      expect(read.jobs.length).toBeGreaterThan(0);
    });
  });

  function input(overrides: Partial<BoardJobInput> = {}): BoardJobInput {
    return {
      listing: {
        id: '42',
        title: 'Senior Backend Engineers',
        company: '',
        description: 'ignored',
        url: 'https://jobs.example/42',
        location: 'Remote: Argentina',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        employmentType: 'FULLTIME',
        salaryMin: 50_000,
        salaryCurrency: 'EUR',
        postedDate: new Date('2026-10-01T12:00:00Z'),
        source: 'greenhouse',
      },
      description: 'At least 4 years of experience with Go.',
      sourceUpdatedAt: new Date('2026-10-02T12:00:00Z'),
      officeNames: ['Buenos Aires'],
      ...overrides,
    };
  }
  const BOARD = {
    site: 'greenhouse' as const,
    slug: 'acme-inc',
    companyName: 'Acme',
  };
  const hashOf = (
    job: BoardJobInput,
    board:
      | typeof BOARD
      | { site: BoardSite; slug: string; companyName: null } = BOARD,
  ) => boardPostingWrite(job, board, TO_USD, NOW)!.rowHash;

  it('derives every column, with the board name for a job without its own', () => {
    const written = boardPostingWrite(input(), BOARD, TO_USD, NOW)!;

    expect(written).toMatchObject({
      described: true,
      sourceUpdatedAt: new Date('2026-10-02T12:00:00Z'),
      officeNames: ['Buenos Aires'],
    });
    expect(written.posting).toMatchObject({
      source: 'greenhouse',
      external_id: '42',
      company: 'Acme',
      description: 'At least 4 years of experience with Go.',
      description_complete: true,
      seniority: 'senior',
      min_years_experience: 4,
      salary_min: 50_000,
      salary_min_usd: 58_500,
      location_restrictions: ['AR'],
      remote_scope: 'restricted',
      search_words: [...matchWordSet('Senior Backend Engineers')],
      content_hash: jobContentHash({
        title: 'Senior Backend Engineers',
        company: 'Acme',
        description: 'At least 4 years of experience with Go.',
      }),
      last_seen_at: NOW,
    });
    expect(
      boardPostingWrite(input(), { ...BOARD, companyName: null }, TO_USD, NOW)!
        .posting.company,
    ).toBe('Acme Inc');
  });

  it('writes a job without a text as not described', () => {
    const written = boardPostingWrite(
      input({ description: null }),
      BOARD,
      TO_USD,
      NOW,
    )!;

    expect(written.described).toBe(false);
    expect(written.posting).toMatchObject({
      description: '',
      description_complete: false,
      min_years_experience: null,
      content_hash: jobContentHash({
        title: 'Senior Backend Engineers',
        company: 'Acme',
        description: '',
      }),
    });
  });

  it('writes the site as the source, whatever the listing says', () => {
    const job = input();
    job.listing.source = 'Greenhouse-Live';

    expect(boardPostingWrite(job, BOARD, TO_USD, NOW)!.posting.source).toBe(
      'greenhouse',
    );
  });

  describe('row hash', () => {
    it('is the same for the same read, whatever the text', () => {
      expect(hashOf(input())).toMatch(/^[0-9a-f]{40}$/);
      expect(hashOf(input())).toBe(hashOf(input()));
      expect(hashOf(input({ description: 'Another text.' }))).toBe(
        hashOf(input()),
      );
      expect(hashOf(input({ description: null }))).toBe(hashOf(input()));
    });

    it("changes with the company: the job's own, or the board's it resolves to", () => {
      const own = input();
      own.listing.company = 'Acme Labs';

      expect(hashOf(own)).not.toBe(hashOf(input()));
      expect(hashOf(input(), { ...BOARD, companyName: 'Acme Corp' })).not.toBe(
        hashOf(input()),
      );
      expect(hashOf(input(), { ...BOARD, companyName: null })).not.toBe(
        hashOf(input()),
      );
    });

    it('changes with the offices and the Greenhouse updated_at', () => {
      expect(hashOf(input({ officeNames: ['Córdoba'] }))).not.toBe(
        hashOf(input()),
      );
      expect(
        hashOf(input({ sourceUpdatedAt: new Date('2026-10-03T12:00:00Z') })),
      ).not.toBe(hashOf(input()));
    });

    it('changes with the listing', () => {
      const moved = input();
      moved.listing.location = 'Remote: Brazil';
      const paid = input();
      paid.listing.salaryMax = 70_000;

      expect(hashOf(moved)).not.toBe(hashOf(input()));
      expect(hashOf(paid)).not.toBe(hashOf(input()));
    });
  });
});
