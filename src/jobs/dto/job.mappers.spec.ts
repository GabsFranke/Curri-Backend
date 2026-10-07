import { JobMatchScore } from '../shared/matching/matching.types';
import { JobListing } from '../types/job.types';
import {
  JobMatchResultRow,
  jobKey,
  matchResultRowToDto,
  toDescriptionSnippet,
  toJobListingDto,
  toJobMatchScoreDto,
} from './job.mappers';

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'fx-01',
    source: 'fixture',
    title: 'Backend Engineer',
    company: 'Lumen Freight',
    description: 'Short description.',
    url: 'https://jobs.example.com/fx-01',
    location: 'Berlin',
    postedDate: new Date('2026-09-30T08:00:00.000Z'),
    ...overrides,
  };
}

function score(overrides: Partial<JobMatchScore> = {}): JobMatchScore {
  return {
    jobId: 'fx-01',
    source: 'fixture',
    jobTitle: 'Backend Engineer',
    company: 'Lumen Freight',
    mustHaveSkills: 80,
    niceToHaveSkills: 50,
    experience: 100,
    domain: 70,
    roleFit: 90,
    overall: 79,
    fitInsight: 'You meet most of the required skills.',
    matchedMustHaveSkills: ['Node.js'],
    missingMustHaveSkills: ['Go'],
    matchedNiceToHaveSkills: [],
    missingNiceToHaveSkills: ['Kafka'],
    ...overrides,
  };
}

describe('jobKey', () => {
  it('joins source and job id with a colon', () => {
    expect(jobKey('jsearch', 'abc==')).toBe('jsearch:abc==');
  });
});

describe('toDescriptionSnippet', () => {
  it('collapses whitespace and keeps short text whole', () => {
    expect(toDescriptionSnippet('  Line one.\n\n\tLine   two. ')).toBe(
      'Line one. Line two.',
    );
  });

  it('cuts long text to at most 500 chars on a word boundary with an ellipsis', () => {
    const snippet = toDescriptionSnippet('word '.repeat(300));

    expect(snippet.length).toBeLessThanOrEqual(500);
    expect(snippet.endsWith('word…')).toBe(true);
  });

  it('hard-cuts text without spaces', () => {
    const snippet = toDescriptionSnippet('x'.repeat(2000));

    expect(snippet).toHaveLength(500);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('returns an empty string for a non-string', () => {
    expect(toDescriptionSnippet(undefined as unknown as string)).toBe('');
  });
});

describe('toJobListingDto', () => {
  it('maps a listing with a snippet, an ISO date and no sourceIds', () => {
    const dto = toJobListingDto(
      listing({
        description: 'Long text. '.repeat(200),
        sourceIds: { fixture: 'fx-01' },
        sourceTags: ['fixture'],
        isRemote: false,
        employmentType: 'CONTRACTOR',
        salaryMin: 90000,
        salaryMax: 110000,
        salaryCurrency: 'EUR',
      }),
      { snippet: true },
    );

    expect(dto).toEqual({
      id: 'fx-01',
      source: 'fixture',
      title: 'Backend Engineer',
      company: 'Lumen Freight',
      description: expect.any(String),
      url: 'https://jobs.example.com/fx-01',
      location: 'Berlin',
      isRemote: false,
      employmentType: 'CONTRACTOR',
      salaryMin: 90000,
      salaryMax: 110000,
      salaryCurrency: 'EUR',
      postedDate: '2026-09-30T08:00:00.000Z',
      sourceTags: ['fixture'],
    });
    expect(dto.description.length).toBeLessThanOrEqual(500);
    expect(dto).not.toHaveProperty('sourceIds');
  });

  it('omits optional fields that are not set and defaults url to an empty string', () => {
    const dto = toJobListingDto(
      listing({ url: undefined as unknown as string }),
      { snippet: true },
    );

    expect(Object.keys(dto).sort()).toEqual(
      [
        'company',
        'description',
        'id',
        'location',
        'postedDate',
        'source',
        'title',
        'url',
      ].sort(),
    );
    expect(dto.url).toBe('');
  });

  it('keeps the full description (up to 12000 chars) when snippet is false', () => {
    const full = 'Paragraph one.\n\nParagraph two.';

    expect(
      toJobListingDto(listing({ description: full }), { snippet: false })
        .description,
    ).toBe(full);
    expect(
      toJobListingDto(listing({ description: 'y'.repeat(13000) }), {
        snippet: false,
      }).description,
    ).toHaveLength(12000);
  });

  it('accepts an ISO string postedDate (JSON snapshots) and blanks an invalid one', () => {
    expect(
      toJobListingDto(
        { ...listing(), postedDate: '2026-09-01T00:00:00.000Z' },
        { snippet: true },
      ).postedDate,
    ).toBe('2026-09-01T00:00:00.000Z');
    expect(
      toJobListingDto(
        { ...listing(), postedDate: 'not a date' },
        { snippet: true },
      ).postedDate,
    ).toBe('');
  });
});

describe('toJobMatchScoreDto', () => {
  const scoredAt = new Date('2026-10-07T10:00:00.000Z');

  it('adds tier, the 5-item breakdown and scoredAt', () => {
    const dto = toJobMatchScoreDto(score(), scoredAt);

    expect(dto).toMatchObject({
      jobId: 'fx-01',
      source: 'fixture',
      overall: 79,
      tier: 'moderate',
      mustHaveSkills: 80,
      scoredAt: '2026-10-07T10:00:00.000Z',
      missingMustHaveSkills: ['Go'],
      fitInsight: 'You meet most of the required skills.',
    });
    expect(dto.breakdown).toEqual([
      {
        key: 'mustHaveSkills',
        label: 'Must-have skills',
        weight: 0.5,
        maxPoints: 50,
        score: 80,
        points: 40,
      },
      {
        key: 'niceToHaveSkills',
        label: 'Nice-to-have skills',
        weight: 0.15,
        maxPoints: 15,
        score: 50,
        points: 7.5,
      },
      {
        key: 'experience',
        label: 'Experience',
        weight: 0.15,
        maxPoints: 15,
        score: 100,
        points: 15,
      },
      {
        key: 'domain',
        label: 'Domain',
        weight: 0.1,
        maxPoints: 10,
        score: 70,
        points: 7,
      },
      {
        key: 'roleFit',
        label: 'Role fit',
        weight: 0.1,
        maxPoints: 10,
        score: 90,
        points: 9,
      },
    ]);
    const sum = dto.breakdown.reduce((total, item) => total + item.points, 0);
    expect(Math.abs(sum - dto.overall)).toBeLessThanOrEqual(1);
  });

  it.each([
    [80, 'strong'],
    [79, 'moderate'],
    [60, 'moderate'],
    [59, 'weak'],
  ])('maps overall %i to tier %s', (overall, tier) => {
    expect(toJobMatchScoreDto(score({ overall }), scoredAt).tier).toBe(tier);
  });

  it('rounds points to one decimal', () => {
    const dto = toJobMatchScoreDto(score({ niceToHaveSkills: 33 }), scoredAt);

    expect(dto.breakdown[1].points).toBe(5);
    expect(
      toJobMatchScoreDto(score({ niceToHaveSkills: 37 }), scoredAt).breakdown[1]
        .points,
    ).toBe(5.6);
  });

  it('clamps and rounds out-of-range scores', () => {
    const dto = toJobMatchScoreDto(
      score({ overall: 100.6, mustHaveSkills: -4, roleFit: Number.NaN }),
      scoredAt,
    );

    expect(dto.overall).toBe(100);
    expect(dto.mustHaveSkills).toBe(0);
    expect(dto.roleFit).toBe(0);
  });

  it('copies skill arrays instead of sharing them', () => {
    const source = score();
    const dto = toJobMatchScoreDto(source, scoredAt);

    expect(dto.matchedMustHaveSkills).toEqual(source.matchedMustHaveSkills);
    expect(dto.matchedMustHaveSkills).not.toBe(source.matchedMustHaveSkills);
  });
});

describe('matchResultRowToDto', () => {
  const row = (
    overrides: Partial<JobMatchResultRow> = {},
  ): JobMatchResultRow => ({
    source: 'fixture',
    external_job_id: 'fx-02',
    overall: 85,
    score: score({
      jobId: 'stale',
      overall: 10,
    }) as unknown as JobMatchResultRow['score'],
    fit_insight: 'Stored insight.',
    scored_at: new Date('2026-10-06T09:30:00.000Z'),
    ...overrides,
  });

  it('takes identity, overall, insight and time from the columns', () => {
    const dto = matchResultRowToDto(row());

    expect(dto).toMatchObject({
      jobId: 'fx-02',
      source: 'fixture',
      overall: 85,
      tier: 'strong',
      fitInsight: 'Stored insight.',
      scoredAt: '2026-10-06T09:30:00.000Z',
      jobTitle: 'Backend Engineer',
      mustHaveSkills: 80,
      missingNiceToHaveSkills: ['Kafka'],
    });
    expect(dto.breakdown).toHaveLength(5);
  });

  it('tolerates a malformed score JSON', () => {
    const dto = matchResultRowToDto(
      row({ score: ['not', 'an', 'object'] as JobMatchResultRow['score'] }),
    );

    expect(dto).toMatchObject({
      jobTitle: '',
      company: '',
      mustHaveSkills: 0,
      matchedMustHaveSkills: [],
      overall: 85,
    });
  });

  it('drops non-string entries from stored skill lists', () => {
    const dto = matchResultRowToDto(
      row({
        score: {
          matchedMustHaveSkills: ['SQL', 3, null],
        } as JobMatchResultRow['score'],
      }),
    );

    expect(dto.matchedMustHaveSkills).toEqual(['SQL']);
  });
});
