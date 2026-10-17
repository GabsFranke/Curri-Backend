import { usdConverter } from '../currency/usd-converter';
import { jobContentHash } from '../postings/content-hash.util';
import { matchWordSet } from '../providers/feed-search.util';
import { boardPostingWrite } from './board-posting-write';
import type { BoardSite } from './board-sites';
import type { BoardJobInput } from './readers/board-reader';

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

describe('boardPostingWrite', () => {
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
