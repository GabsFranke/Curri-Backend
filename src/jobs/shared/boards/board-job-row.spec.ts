import { boardJobRow } from './board-job-row';
import type { BoardJobInput } from './readers/board-reader';

function input(overrides: Partial<BoardJobInput> = {}): BoardJobInput {
  return {
    listing: {
      id: '42',
      title: 'Senior Backend Engineers',
      company: 'Acme',
      description: 'ignored',
      url: 'https://jobs.example/42',
      location: 'Remote: Argentina',
      isRemote: true,
      remoteScope: 'restricted',
      locationRestrictions: ['AR'],
      employmentType: 'FULLTIME',
      salaryMin: 50_000,
      salaryMax: undefined,
      postedDate: new Date('2026-10-01T12:00:00Z'),
      source: 'greenhouse',
    },
    description: 'The text',
    sourceUpdatedAt: new Date('2026-10-02T12:00:00Z'),
    officeNames: ['Buenos Aires'],
    ...overrides,
  };
}

describe('boardJobRow', () => {
  it('stores the columns, the other listing fields in details, and the title words', () => {
    const row = boardJobRow(input());

    expect(row).toMatchObject({
      external_id: '42',
      title: 'Senior Backend Engineers',
      company: 'Acme',
      url: 'https://jobs.example/42',
      is_remote: true,
      remote_scope: 'restricted',
      location_restrictions: ['AR'],
      country: null,
      posted_at: '2026-10-01T12:00:00.000Z',
      source_updated_at: '2026-10-02T12:00:00.000Z',
      office_names: ['Buenos Aires'],
      details: { employmentType: 'FULLTIME', salaryMin: 50_000 },
      description: 'The text',
      search_words: [
        'senior',
        'backend',
        'seniorbackend',
        'engineer',
        'backendengineer',
      ],
    });
    expect(row.row_hash).toMatch(/^[0-9a-f]{40}$/);
  });

  it('keeps no company when the feed names none, and no date when invalid', () => {
    const base = input();
    const row = boardJobRow({
      ...base,
      listing: { ...base.listing, company: '', postedDate: new Date(NaN) },
      sourceUpdatedAt: null,
    });

    expect(row).toMatchObject({
      company: null,
      posted_at: null,
      source_updated_at: null,
    });
  });

  it('hashes everything but the description', () => {
    const hash = boardJobRow(input()).row_hash;

    expect(boardJobRow(input({ description: null })).row_hash).toBe(hash);
    expect(boardJobRow(input({ description: 'Other' })).row_hash).toBe(hash);
    expect(
      boardJobRow(input({ sourceUpdatedAt: new Date('2026-10-03T00:00:00Z') }))
        .row_hash,
    ).not.toBe(hash);
    expect(boardJobRow(input({ officeNames: [] })).row_hash).not.toBe(hash);
    const base = input();
    expect(
      boardJobRow({
        ...base,
        listing: { ...base.listing, salaryMin: 60_000 },
      }).row_hash,
    ).not.toBe(hash);
  });

  it('drops NUL characters, which Postgres text cannot hold', () => {
    const base = input();
    const row = boardJobRow({
      ...base,
      listing: { ...base.listing, title: 'Data\u0000 Engineer' },
      description: 'a\u0000b',
    });

    expect(row.title).toBe('Data Engineer');
    expect(row.description).toBe('ab');
  });
});
