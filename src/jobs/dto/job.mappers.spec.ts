import { JobMatchRun, JobSearchRun, Prisma } from '@prisma/client';
import { JobMatchScore } from '../shared/matching/matching.types';
import { MATCH_SCORE_VERSION } from '../shared/matching/score-v3.util';
import { JobListing } from '../types/job.types';
import {
  JobStateRow,
  jsonStringArray,
  OLD_SCORE_SUMMARY,
  postingToJobListingDto,
  PostingListingRow,
  stateMatchToDto,
  StateMatchRow,
  toDescriptionSnippet,
  toJobListingDto,
  toJobMatchScoreDto,
  toJobStateDto,
  toMatchRunDto,
  toSearchFiltersDto,
  toSearchRunDto,
  readStoredScore,
  toStoredScore,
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

/** A scored job: every part stated, a met, a meaning-met and missing requirements. */
function score(overrides: Partial<JobMatchScore> = {}): JobMatchScore {
  return {
    jobId: 'fx-01',
    source: 'fixture',
    jobTitle: 'Backend Engineer',
    company: 'Lumen Freight',
    readingFingerprint: 'fingerprint-1',
    version: MATCH_SCORE_VERSION,
    readingId: 'reading-1',
    threshold: 0.5,
    overall: 79,
    parts: { must: 80, nice: 50, experience: 100, role: 90 },
    requirements: [
      {
        text: 'Node.js',
        kind: 'must',
        core: true,
        verdict: 'met',
        via: 'exact',
        similarity: null,
        evidence: 'Built Node.js services',
      },
      {
        text: 'Event streaming',
        kind: 'must',
        core: false,
        verdict: 'met',
        via: 'embedding',
        similarity: 0.6123,
        evidence: 'Ran message queues',
      },
      {
        text: 'Go',
        kind: 'must',
        core: false,
        verdict: 'missing',
        via: null,
        similarity: 0.3011,
        evidence: null,
      },
      {
        text: 'On-call rotation',
        kind: 'other',
        core: false,
        verdict: 'missing',
        via: null,
        similarity: null,
        evidence: null,
      },
      {
        text: 'Kafka',
        kind: 'nice',
        core: false,
        verdict: 'met',
        via: 'exact',
        similarity: null,
        evidence: null,
      },
    ],
    experience: {
      years: 6.25,
      statedYears: null,
      datedYears: 6.25,
      level: 'senior',
      minYears: 5,
      jobLevel: 'senior',
    },
    role: { category: 'backend', strength: 90, levelFit: 100 },
    summary:
      'You meet 2 of 4 must-have requirements (missing Go, On-call rotation); experience fits.',
    basedOnSkillsOnly: false,
    ...overrides,
  };
}

/** A score as the old scorer stored it (no version). */
const OLD_FORMAT_SCORE = {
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
};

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
        seniority: 'senior',
        minYearsExperience: 5,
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
      seniority: 'senior',
      minYearsExperience: 5,
      locationRestrictions: [],
      timezoneRestrictions: [],
      remoteScope: null,
      expiresAt: null,
      attribution: null,
      syndicationAllowed: true,
      descriptionComplete: true,
    });
    expect(dto.description.length).toBeLessThanOrEqual(500);
    expect(dto).not.toHaveProperty('sourceIds');
  });

  it('maps the reach and credits a source whose terms require it', () => {
    const dto = toJobListingDto(
      listing({
        url: 'https://himalayas.app/companies/acme/jobs/dev',
        locationRestrictions: ['AR', 'BR'],
        timezoneRestrictions: [-3, -2],
        remoteScope: 'restricted',
        expiresAt: new Date('2026-12-01T00:00:00.000Z'),
      }),
      {
        snippet: true,
        terms: { attributionName: 'Himalayas', syndicationAllowed: false },
      },
    );

    expect(dto).toMatchObject({
      locationRestrictions: ['AR', 'BR'],
      timezoneRestrictions: [-3, -2],
      remoteScope: 'restricted',
      expiresAt: '2026-12-01T00:00:00.000Z',
      attribution: {
        name: 'Himalayas',
        url: 'https://himalayas.app/companies/acme/jobs/dev',
      },
      syndicationAllowed: false,
    });
    expect(
      toJobListingDto(listing({ expiresAt: new Date('not a date') }), {
        snippet: true,
        terms: { attributionName: null, syndicationAllowed: true },
      }),
    ).toMatchObject({ expiresAt: null, attribution: null });
  });

  it('keeps 0 years and drops an unknown seniority', () => {
    const dto = toJobListingDto(
      listing({ seniority: 'guru', minYearsExperience: 0 }),
      { snippet: true },
    );

    expect(dto).not.toHaveProperty('seniority');
    expect(dto.minYearsExperience).toBe(0);
  });

  it('omits optional fields that are not set and defaults url to an empty string', () => {
    const dto = toJobListingDto(
      listing({ url: undefined as unknown as string }),
      { snippet: true },
    );

    expect(Object.keys(dto).sort()).toEqual(
      [
        'attribution',
        'company',
        'description',
        'descriptionComplete',
        'expiresAt',
        'id',
        'location',
        'locationRestrictions',
        'postedDate',
        'remoteScope',
        'source',
        'syndicationAllowed',
        'timezoneRestrictions',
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

describe('descriptionComplete', () => {
  it('reports an excerpt-only description on the wire', () => {
    expect(
      toJobListingDto(listing({ descriptionComplete: false }), {
        snippet: true,
      }).descriptionComplete,
    ).toBe(false);
    expect(
      postingToJobListingDto(postingRow({ description_complete: false }), {
        snippet: false,
      }).descriptionComplete,
    ).toBe(false);
  });
});

describe('toJobMatchScoreDto', () => {
  const scoredAt = new Date('2026-10-07T10:00:00.000Z');
  const identity = {
    jobId: 'fx-01',
    source: 'fixture',
    jobTitle: 'Backend Engineer',
    company: 'Lumen Freight',
  };

  it('maps every stated part, requirement, the experience, the role and the summary', () => {
    expect(toJobMatchScoreDto(score(), identity, scoredAt)).toStrictEqual({
      jobId: 'fx-01',
      source: 'fixture',
      jobTitle: 'Backend Engineer',
      company: 'Lumen Freight',
      overall: 79,
      tier: 'moderate',
      parts: [
        {
          key: 'mustHave',
          label: 'Must-have requirements',
          weight: 0.5556,
          score: 80,
          points: 44.4,
        },
        {
          key: 'niceToHave',
          label: 'Nice-to-have skills',
          weight: 0.1667,
          score: 50,
          points: 8.3,
        },
        {
          key: 'experience',
          label: 'Experience',
          weight: 0.1667,
          score: 100,
          points: 16.7,
        },
        {
          key: 'roleFit',
          label: 'Role fit',
          weight: 0.111,
          score: 90,
          points: 10,
        },
      ],
      notStated: [],
      requirements: [
        {
          text: 'Node.js',
          kind: 'must',
          core: true,
          met: true,
          via: 'name',
          evidence: 'Built Node.js services',
        },
        {
          text: 'Event streaming',
          kind: 'must',
          core: false,
          met: true,
          via: 'meaning',
          evidence: 'Ran message queues',
        },
        {
          text: 'Go',
          kind: 'must',
          core: false,
          met: false,
          via: null,
          evidence: null,
        },
        {
          text: 'On-call rotation',
          kind: 'other',
          core: false,
          met: false,
          via: null,
          evidence: null,
        },
        {
          text: 'Kafka',
          kind: 'nice',
          core: false,
          met: true,
          via: 'name',
          evidence: null,
        },
      ],
      experience: {
        candidateYears: 6.3,
        candidateLevel: 'senior',
        requiredYears: 5,
        requiredLevel: 'senior',
      },
      role: { category: 'backend', strength: 90, levelFit: 100 },
      summary:
        'You meet 2 of 4 must-have requirements (missing Go, On-call rotation); experience fits.',
      basedOnSkillsOnly: false,
      scoredAt: '2026-10-07T10:00:00.000Z',
    });
  });

  it('leaves unstated parts out and rescales the weights of the others to sum to 1', () => {
    const dto = toJobMatchScoreDto(
      score({ parts: { must: 80, nice: null, experience: 100, role: null } }),
      identity,
      scoredAt,
    );

    expect(dto.parts).toEqual([
      expect.objectContaining({
        key: 'mustHave',
        weight: 0.7692,
        points: 61.5,
      }),
      expect.objectContaining({
        key: 'experience',
        weight: 0.2308,
        points: 23.1,
      }),
    ]);
    expect(dto.notStated).toEqual(['niceToHave', 'roleFit']);
  });

  it.each([
    { must: 80, nice: 50, experience: 100, role: 90 },
    { must: 33, nice: 66, experience: null, role: 12 },
    { must: 100, nice: null, experience: null, role: null },
    { must: 0, nice: 7, experience: 41, role: null },
  ])(
    'gives weights summing to 1 and points summing to the overall: %p',
    (parts) => {
      const dto = toJobMatchScoreDto(score({ parts }), identity, scoredAt);

      expect(dto.parts.reduce((sum, part) => sum + part.weight, 0)).toBeCloseTo(
        1,
        10,
      );
      const overall =
        (parts.must * 0.5 +
          (parts.nice ?? 0) * 0.15 +
          (parts.experience ?? 0) * 0.15 +
          (parts.role ?? 0) * 0.1) /
        (0.5 +
          (parts.nice === null ? 0 : 0.15) +
          (parts.experience === null ? 0 : 0.15) +
          (parts.role === null ? 0 : 0.1));
      const points = dto.parts.reduce((sum, part) => sum + part.points, 0);
      expect(Math.abs(points - overall)).toBeLessThanOrEqual(0.2);
    },
  );

  it.each([
    [80, 'strong'],
    [79, 'moderate'],
    [70, 'moderate'],
    [69, 'weak'],
  ])('maps overall %i to tier %s', (overall, tier) => {
    expect(
      toJobMatchScoreDto(score({ overall }), identity, scoredAt).tier,
    ).toBe(tier);
  });

  it('takes the overall given over the score, clamped and rounded', () => {
    expect(toJobMatchScoreDto(score(), identity, scoredAt, 85.4).overall).toBe(
      85,
    );
    expect(
      toJobMatchScoreDto(score({ overall: 100.6 }), identity, scoredAt).overall,
    ).toBe(100);
    expect(
      toJobMatchScoreDto(score({ overall: Number.NaN }), identity, scoredAt)
        .overall,
    ).toBe(0);
  });

  it('reports no required years when the posting asks none, and no role without a category', () => {
    const dto = toJobMatchScoreDto(
      score({
        experience: {
          years: 2,
          statedYears: null,
          datedYears: 2,
          level: null,
          minYears: 0,
          jobLevel: 'mid',
        },
        role: { category: null, strength: null, levelFit: 100 },
      }),
      identity,
      scoredAt,
    );

    expect(dto.experience).toEqual({
      candidateYears: 2,
      candidateLevel: null,
      requiredYears: null,
      requiredLevel: 'mid',
    });
    expect(dto.role).toBeNull();
  });

  it('carries a fallback score as based on skills only', () => {
    expect(
      toJobMatchScoreDto(
        score({ readingId: null, basedOnSkillsOnly: true }),
        identity,
        scoredAt,
      ).basedOnSkillsOnly,
    ).toBe(true);
  });
});

describe('toStoredScore and readStoredScore', () => {
  it('stores the score without the listing identity or fingerprint, and reads it back', () => {
    const stored = toStoredScore(score());

    expect(Object.keys(stored).sort()).toEqual([
      'basedOnSkillsOnly',
      'experience',
      'overall',
      'parts',
      'readingId',
      'requirements',
      'role',
      'summary',
      'threshold',
      'version',
    ]);
    const {
      jobId,
      source,
      jobTitle,
      company,
      readingFingerprint,
      ...expected
    } = score();
    expect(readStoredScore(stored as Prisma.JsonValue)).toStrictEqual(expected);
  });

  it('reads the old format, another version and malformed JSON as null', () => {
    expect(readStoredScore(OLD_FORMAT_SCORE as Prisma.JsonValue)).toBeNull();
    expect(
      readStoredScore({
        ...(toStoredScore(score()) as Record<string, unknown>),
        version: 1,
      } as Prisma.JsonValue),
    ).toBeNull();
    expect(readStoredScore(['not', 'an', 'object'])).toBeNull();
    expect(readStoredScore(null)).toBeNull();
    expect(
      readStoredScore({
        version: MATCH_SCORE_VERSION,
        parts: 'broken',
      } as Prisma.JsonValue),
    ).toBeNull();
  });

  it('reads unexpected values inside a stored score defensively', () => {
    const stored = {
      ...(toStoredScore(score()) as Record<string, unknown>),
      requirements: [
        'not an object',
        { text: 'Go', kind: 'weird', verdict: 'maybe', via: 'telepathy' },
      ],
      experience: { years: 'six', level: 'wizard', jobLevel: 7 },
      role: { category: 42, strength: 'high' },
      summary: null,
    };

    expect(readStoredScore(stored as Prisma.JsonValue)).toMatchObject({
      requirements: [
        {
          text: 'Go',
          kind: 'must',
          core: false,
          verdict: 'missing',
          via: null,
          similarity: null,
          evidence: null,
        },
      ],
      experience: {
        years: 0,
        statedYears: null,
        level: null,
        minYears: 0,
        jobLevel: 'mid',
      },
      role: { category: null, strength: null, levelFit: 0 },
      summary: '',
    });
  });
});

describe('jsonStringArray', () => {
  it('keeps string items of an array and returns [] otherwise', () => {
    expect(jsonStringArray(['a', 1, null, 'b'])).toEqual(['a', 'b']);
    expect(jsonStringArray({ a: 1 })).toEqual([]);
    expect(jsonStringArray(undefined)).toEqual([]);
  });
});

describe('toSearchFiltersDto', () => {
  it('keeps the salary currency and period of a stored filter', () => {
    expect(
      toSearchFiltersDto({
        salaryMin: 2_000_000,
        salaryCurrency: 'ARS',
        salaryPeriod: 'month',
      }),
    ).toEqual({
      salaryMin: 2_000_000,
      salaryCurrency: 'ARS',
      salaryPeriod: 'month',
    });
    expect(
      toSearchFiltersDto({
        salaryMin: 100_000,
        salaryCurrency: 'ars',
        salaryPeriod: 'week',
      }),
    ).toEqual({ salaryMin: 100_000 });
    expect(toSearchFiltersDto({ salaryMin: 1_000_000_000_000 })).toEqual({
      salaryMin: 1_000_000_000_000,
    });
    expect(toSearchFiltersDto({ salaryMin: 1_000_000_000_001 })).toEqual({});
  });

  it('keeps only well-typed filter fields', () => {
    expect(
      toSearchFiltersDto({
        remote: 'yes',
        salaryMin: 90000,
        sources: ['fixture', 7],
        matchTier: 'excellent',
      }),
    ).toEqual({ salaryMin: 90000, sources: ['fixture'] });
  });

  it('keeps every valid field of the filter model', () => {
    const filters = {
      remote: false,
      employmentTypes: ['FULLTIME', 'INTERN'],
      seniorities: ['entry', 'mid'],
      maxYearsExperience: 0,
      salaryMin: 0,
      salaryRequired: true,
      datePosted: '3days',
      hideStale: false,
      hideViewed: true,
      hideApplied: true,
      matchTiers: ['moderate', 'unscored'],
      titleIncludes: ['Frontend'],
      titleExcludes: ['Senior', 'Lead'],
      keywordIncludes: ['React'],
      keywordExcludes: ['.net'],
      companies: ['Acme, Inc.'],
      excludeCompanies: ['Globex'],
      locations: ['Lisbon'],
      sources: ['fixture'],
      eligibleCountries: ['AR', 'BR'],
      excludeWorldwide: true,
    };

    expect(toSearchFiltersDto(filters)).toEqual(filters);
  });

  it('keeps valid eligibleCountries uppercased, each once, at most 10', () => {
    expect(
      toSearchFiltersDto({
        eligibleCountries: ['ar', 'AR', 'ZZ', 7, 'Argentina', 'br'],
        excludeWorldwide: 'yes',
      }),
    ).toEqual({ eligibleCountries: ['AR', 'BR'] });
    expect(
      toSearchFiltersDto({
        eligibleCountries: 'AR,BR'
          .split(',')
          .concat('CL CO PE UY PY BO EC VE MX'.split(' ')),
      })?.eligibleCountries,
    ).toHaveLength(10);
    expect(toSearchFiltersDto({ eligibleCountries: [] })).toEqual({});
  });

  it('drops unknown keys and invalid values', () => {
    expect(
      toSearchFiltersDto({
        age: 'all',
        hideStale: 'true',
        salaryMin: 1.5,
        maxYearsExperience: 21,
        datePosted: 'year',
        employmentTypes: ['FULLTIME', 'TEMP', 'FULLTIME', 3],
        seniorities: 'senior',
        matchTiers: ['great'],
      }),
    ).toEqual({ employmentTypes: ['FULLTIME'] });
    expect(
      toSearchFiltersDto({ salaryMin: -1, maxYearsExperience: -1 }),
    ).toEqual({});
  });

  it('reads a legacy matchTier as matchTiers, unless matchTiers is set', () => {
    expect(toSearchFiltersDto({ remote: false, matchTier: 'strong' })).toEqual({
      remote: false,
      matchTiers: ['strong'],
    });
    expect(
      toSearchFiltersDto({ matchTier: 'strong', matchTiers: ['weak'] }),
    ).toEqual({ matchTiers: ['weak'] });
    expect(toSearchFiltersDto({ matchTier: 'unscored' })).toEqual({});
  });

  it('normalizes free-text lists like the request validation', () => {
    expect(
      toSearchFiltersDto({
        titleExcludes: ['  Senior ', 'senior', 'Staff   Engineer', '', 7],
        companies: ['x'.repeat(61), 'Acme'],
        locations: Array.from({ length: 25 }, (_v, i) => `city ${i}`),
      }),
    ).toEqual({
      titleExcludes: ['Senior', 'Staff Engineer'],
      companies: ['Acme'],
      locations: Array.from({ length: 20 }, (_v, i) => `city ${i}`),
    });
  });

  it('cleans control characters out of stored terms', () => {
    expect(
      toSearchFiltersDto({
        companies: ['Acme\u0000Corp', '\u0000', 'acme corp'],
      }),
    ).toEqual({ companies: ['Acme Corp'] });
  });

  it('leaves out empty lists', () => {
    expect(
      toSearchFiltersDto({
        titleIncludes: [],
        companies: ['   '],
        seniorities: [],
        matchTiers: [],
        sources: [],
      }),
    ).toEqual({});
  });

  it('returns null for a non-object', () => {
    expect(toSearchFiltersDto(['remote'])).toBeNull();
    expect(toSearchFiltersDto(null)).toBeNull();
  });
});

function postingRow(
  overrides: Partial<PostingListingRow> = {},
): PostingListingRow {
  return {
    source: 'fixture',
    external_id: 'fx-07',
    title: 'Platform Engineer',
    company: 'Northwind Labs',
    description: 'Build things. '.repeat(100),
    description_complete: true,
    url: 'https://jobs.example.com/fx-07',
    location: 'Remote (EU)',
    is_remote: true,
    employment_type: 'FULLTIME',
    salary_min: 70000,
    salary_max: null,
    salary_currency: 'EUR',
    salary_min_usd: 82000,
    salary_max_usd: null,
    salary_period: null,
    posted_at: new Date('2026-09-20T00:00:00.000Z'),
    seniority: 'lead',
    min_years_experience: 7,
    country: null,
    location_restrictions: [],
    timezone_restrictions: [],
    remote_scope: 'unknown',
    expires_at: null,
    ...overrides,
  };
}

describe('postingToJobListingDto', () => {
  it('uses the external id and maps the columns, with a snippet', () => {
    const dto = postingToJobListingDto(postingRow(), { snippet: true });

    expect(dto).toEqual({
      id: 'fx-07',
      source: 'fixture',
      title: 'Platform Engineer',
      company: 'Northwind Labs',
      description: expect.any(String),
      url: 'https://jobs.example.com/fx-07',
      location: 'Remote (EU)',
      isRemote: true,
      employmentType: 'FULLTIME',
      salaryMin: 70000,
      salaryCurrency: 'EUR',
      salaryMinUsd: 82000,
      salaryMaxUsd: null,
      salaryPeriod: null,
      postedDate: '2026-09-20T00:00:00.000Z',
      seniority: 'lead',
      minYearsExperience: 7,
      locationRestrictions: [],
      timezoneRestrictions: [],
      remoteScope: 'unknown',
      expiresAt: null,
      attribution: null,
      syndicationAllowed: true,
      descriptionComplete: true,
    });
    expect(dto.description.length).toBeLessThanOrEqual(500);
    expect(dto).not.toHaveProperty('salaryMax');
  });

  it('maps the reach columns and the listing terms', () => {
    expect(
      postingToJobListingDto(
        postingRow({
          source: 'himalayas',
          url: 'https://himalayas.app/companies/acme/jobs/dev',
          location_restrictions: ['AR'],
          timezone_restrictions: [-3],
          remote_scope: 'restricted',
          expires_at: new Date('2026-12-01T00:00:00.000Z'),
        }),
        {
          snippet: true,
          terms: { attributionName: 'Himalayas', syndicationAllowed: false },
        },
      ),
    ).toMatchObject({
      locationRestrictions: ['AR'],
      timezoneRestrictions: [-3],
      remoteScope: 'restricted',
      expiresAt: '2026-12-01T00:00:00.000Z',
      attribution: {
        name: 'Himalayas',
        url: 'https://himalayas.app/companies/acme/jobs/dev',
      },
      syndicationAllowed: false,
    });
    expect(
      postingToJobListingDto(
        postingRow({ is_remote: false, remote_scope: null, country: 'DE' }),
        { snippet: true },
      ).remoteScope,
    ).toBeNull();
  });

  it('always reports seniority and years, null when unset or unknown', () => {
    expect(
      postingToJobListingDto(
        postingRow({ seniority: null, min_years_experience: null }),
        { snippet: true },
      ),
    ).toMatchObject({ seniority: null, minYearsExperience: null });
    expect(
      postingToJobListingDto(postingRow({ seniority: 'guru' }), {
        snippet: true,
      }).seniority,
    ).toBeNull();
  });

  it('keeps the full description when snippet is false', () => {
    const row = postingRow();

    expect(postingToJobListingDto(row, { snippet: false }).description).toBe(
      row.description,
    );
  });

  it('reports a missing posted date as an empty string', () => {
    expect(
      postingToJobListingDto(postingRow({ posted_at: null }), {
        snippet: true,
      }).postedDate,
    ).toBe('');
  });
});

describe('stateMatchToDto', () => {
  const scoredAt = new Date('2026-10-08T09:00:00.000Z');
  const posting = {
    source: 'fixture',
    external_id: 'fx-01',
    title: 'Backend Engineer',
    company: 'Lumen Freight',
  };
  const identity = {
    jobId: 'fx-01',
    source: 'fixture',
    jobTitle: 'Backend Engineer',
    company: 'Lumen Freight',
  };

  function stateRow(overrides: Partial<StateMatchRow> = {}): StateMatchRow {
    return {
      match_overall: 79,
      match_score: toStoredScore(score()) as Prisma.JsonValue,
      match_scored_at: scoredAt,
      posting,
      ...overrides,
    };
  }

  it('round-trips a stored score to the same wire score', () => {
    expect(stateMatchToDto(stateRow())).toStrictEqual(
      toJobMatchScoreDto(score(), identity, scoredAt),
    );
  });

  it('returns null for an unscored posting', () => {
    expect(stateMatchToDto(stateRow({ match_score: null }))).toBeNull();
    expect(stateMatchToDto(stateRow({ match_scored_at: null }))).toBeNull();
  });

  it('takes identity from the posting and overall from the column', () => {
    const dto = stateMatchToDto(
      stateRow({
        match_overall: 85,
        match_score: toStoredScore(
          score({ jobId: 'stale', source: 'other', overall: 10 }),
        ) as Prisma.JsonValue,
      }),
    );

    expect(dto).toMatchObject({
      jobId: 'fx-01',
      source: 'fixture',
      overall: 85,
      tier: 'strong',
    });
  });

  it('maps a score of the old scorer to its overall and tier only', () => {
    expect(
      stateMatchToDto(
        stateRow({ match_score: OLD_FORMAT_SCORE as Prisma.JsonValue }),
      ),
    ).toStrictEqual({
      jobId: 'fx-01',
      source: 'fixture',
      jobTitle: 'Backend Engineer',
      company: 'Lumen Freight',
      overall: 79,
      tier: 'moderate',
      parts: [],
      notStated: [],
      requirements: [],
      experience: null,
      role: null,
      summary: OLD_SCORE_SUMMARY,
      basedOnSkillsOnly: false,
      scoredAt: '2026-10-08T09:00:00.000Z',
    });
  });

  it('reads the overall of an old score from its JSON when the column is null', () => {
    expect(
      stateMatchToDto(
        stateRow({
          match_overall: null,
          match_score: OLD_FORMAT_SCORE as Prisma.JsonValue,
        }),
      ),
    ).toMatchObject({ overall: 79, tier: 'moderate' });
  });

  it('tolerates a malformed score JSON', () => {
    const dto = stateMatchToDto(
      stateRow({ match_score: ['not', 'an', 'object'] }),
    );

    expect(dto).toMatchObject({
      jobTitle: 'Backend Engineer',
      company: 'Lumen Freight',
      overall: 79,
      parts: [],
      requirements: [],
      summary: OLD_SCORE_SUMMARY,
    });
  });
});

describe('toJobStateDto', () => {
  const row: JobStateRow = {
    first_found_at: new Date('2026-10-01T10:00:00.000Z'),
    last_found_at: new Date('2026-10-08T10:00:00.000Z'),
    seen_at: new Date('2026-10-02T10:00:00.000Z'),
    saved_at: null,
    hidden_at: null,
    applied_at: new Date('2026-10-03T10:00:00.000Z'),
    tailored_cv_id: '0b6f0b8e-3a2c-4d1e-9f00-000000000001',
    custom_description_updated_at: null,
  };

  it('maps timestamps to ISO strings and nulls', () => {
    expect(toJobStateDto(row, true)).toEqual({
      firstFoundAt: '2026-10-01T10:00:00.000Z',
      lastFoundAt: '2026-10-08T10:00:00.000Z',
      seenAt: '2026-10-02T10:00:00.000Z',
      savedAt: null,
      hiddenAt: null,
      appliedAt: '2026-10-03T10:00:00.000Z',
      tailoredCvId: '0b6f0b8e-3a2c-4d1e-9f00-000000000001',
      hasCustomDescription: false,
    });
  });

  it('reports tailoredCvId null when the CV no longer exists', () => {
    expect(toJobStateDto(row, false).tailoredCvId).toBeNull();
  });

  it('reports a pasted description', () => {
    expect(
      toJobStateDto({ ...row, custom_description_updated_at: new Date() }, true)
        .hasCustomDescription,
    ).toBe(true);
  });
});

describe('toSearchRunDto', () => {
  function searchRun(overrides: Partial<JobSearchRun> = {}): JobSearchRun {
    return {
      id: 'run-1',
      auth0_user_id: 'auth0|user-1',
      status: 'partial',
      queries: ['react developer', 3],
      filters: { remote: true },
      locations: ['AR', 'ar', 'ZZ'],
      refresh: false,
      auto_free_match: false,
      free_match_outcome: null,
      auto_score: false,
      auto_score_limit_cents: null,
      auto_score_outcome: null,
      provider_calls: 2,
      postings_found: 14,
      new_postings: 9,
      failures: [
        { provider: 'jsearch', query: 'react developer', reason: 'timeout' },
        { provider: 'jsearch', query: 'x', reason: 'exploded' },
      ],
      error: null,
      lease_expires_at: null,
      started_at: new Date('2026-10-08T10:00:00.000Z'),
      finished_at: new Date('2026-10-08T10:00:05.000Z'),
      created_at: new Date('2026-10-08T09:59:59.000Z'),
      updated_at: new Date('2026-10-08T10:00:05.000Z'),
      ...overrides,
    };
  }

  it('maps a finished run and drops malformed JSON items', () => {
    expect(toSearchRunDto(searchRun())).toEqual({
      id: 'run-1',
      status: 'partial',
      queries: ['react developer'],
      filters: { remote: true },
      locations: ['AR'],
      refresh: false,
      providerCalls: 2,
      postingsFound: 14,
      newPostings: 9,
      failures: [
        { provider: 'jsearch', query: 'react developer', reason: 'timeout' },
      ],
      error: null,
      freeMatch: null,
      autoScore: null,
      createdAt: '2026-10-08T09:59:59.000Z',
      startedAt: '2026-10-08T10:00:00.000Z',
      finishedAt: '2026-10-08T10:00:05.000Z',
    });
  });

  it('reports a requested auto-score with the snapshot limit until an outcome is stored', () => {
    expect(
      toSearchRunDto(
        searchRun({ auto_score: true, auto_score_limit_cents: 150 }),
      ).autoScore,
    ).toEqual({
      status: 'requested',
      skipReason: null,
      matchRunId: null,
      limitCents: 150,
      candidates: 0,
      inOtherRuns: 0,
      unscorable: 0,
      queued: 0,
      leftUnscored: 0,
      stoppedBy: null,
      estimatedCostCents: 0,
      requiredCents: null,
      balanceCents: null,
      availableCents: null,
      remainingSelection: null,
      run: null,
    });
  });

  it('maps a stored auto-score outcome with the run read now', () => {
    const outcome = {
      status: 'queued',
      skipReason: null,
      matchRunId: 'mrun-9',
      limitCents: 100,
      candidates: 90,
      inOtherRuns: 25,
      unscorable: 2,
      queued: 60,
      leftUnscored: 5,
      stoppedBy: 'cost_limit',
      estimatedCostCents: 98.5,
      requiredCents: null,
      balanceCents: 400,
      availableCents: 380,
      remainingSelection: {
        kind: 'top',
        n: 5,
        filters: { remote: true, bogus: 1 },
        view: 'all',
      },
    };

    const dto = toSearchRunDto(
      searchRun({
        auto_score: true,
        auto_score_limit_cents: 100,
        auto_score_outcome: outcome,
      }),
      {
        status: 'running',
        scored: 12,
        skipped: [{ postingId: 'p-1', reason: 'HIDDEN' }],
        cost_cents: null,
        charged_at: null,
      },
    );

    expect(dto.autoScore).toEqual({
      ...outcome,
      remainingSelection: {
        kind: 'top',
        n: 5,
        filters: { remote: true },
        view: 'all',
      },
      run: { status: 'running', scored: 12, skipped: 1, costCents: null },
    });
  });

  it('maps the queue_cap stop of an auto-score outcome', () => {
    const dto = toSearchRunDto(
      searchRun({
        auto_score: true,
        auto_score_limit_cents: 100,
        auto_score_outcome: { status: 'queued', stoppedBy: 'queue_cap' },
      }),
      null,
    );

    expect(dto.autoScore?.stoppedBy).toBe('queue_cap');
  });

  it('reads a malformed stored auto-score outcome defensively', () => {
    const dto = toSearchRunDto(
      searchRun({
        auto_score: true,
        auto_score_limit_cents: 100,
        auto_score_outcome: {
          status: 'skipped',
          skipReason: 'bored',
          stoppedBy: 'moon',
          candidates: 'many',
          requiredCents: '3',
          remainingSelection: { kind: 'filters', n: 3 },
        },
      }),
      {
        status: 'completed',
        scored: 3,
        skipped: [],
        cost_cents: new Prisma.Decimal('4.25'),
        charged_at: new Date(),
      },
    );

    expect(dto.autoScore).toMatchObject({
      status: 'skipped',
      skipReason: null,
      stoppedBy: null,
      candidates: 0,
      requiredCents: null,
      remainingSelection: null,
      run: { status: 'completed', scored: 3, skipped: 0, costCents: 4.25 },
    });
  });

  it('leaves stored not_configured failures out', () => {
    expect(
      toSearchRunDto(
        searchRun({
          status: 'failed',
          failures: [
            { provider: 'careerjet', query: 'react', reason: 'not_configured' },
            { provider: 'none', query: '', reason: 'not_configured' },
            { provider: 'jsearch', query: 'react', reason: 'rate_limited' },
          ],
        }),
      ).failures,
    ).toEqual([
      { provider: 'jsearch', query: 'react', reason: 'rate_limited' },
    ]);
  });

  it('reads a stored partial whose only failures are not_configured as completed', () => {
    expect(
      toSearchRunDto(
        searchRun({
          status: 'partial',
          failures: [
            { provider: 'careerjet', query: 'react', reason: 'not_configured' },
          ],
        }),
      ),
    ).toMatchObject({ status: 'completed', failures: [] });
  });

  it('keeps a stored partial with a reported failure, and a stored failed run', () => {
    const failures = [
      { provider: 'careerjet', query: 'react', reason: 'not_configured' },
      { provider: 'jsearch', query: 'react', reason: 'timeout' },
    ];
    expect(
      toSearchRunDto(searchRun({ status: 'partial', failures })).status,
    ).toBe('partial');
    expect(
      toSearchRunDto(searchRun({ status: 'failed', failures: [failures[0]] }))
        .status,
    ).toBe('failed');
  });

  it('reports a requested free match until the worker stores an outcome', () => {
    expect(
      toSearchRunDto(
        searchRun({
          status: 'queued',
          auto_free_match: true,
          started_at: null,
        }),
      ).freeMatch,
    ).toEqual({
      status: 'requested',
      matchRunId: null,
      postingIds: [],
      reason: null,
    });
  });

  it('maps a stored free match outcome and the error code', () => {
    const dto = toSearchRunDto(
      searchRun({
        status: 'failed',
        error: 'INTERRUPTED',
        auto_free_match: true,
        free_match_outcome: {
          status: 'unavailable',
          matchRunId: null,
          postingIds: ['p-1', 'p-2'],
          reason: 'MATCH_IN_PROGRESS',
        },
      }),
    );

    expect(dto.error).toBe('INTERRUPTED');
    expect(dto.freeMatch).toEqual({
      status: 'unavailable',
      matchRunId: null,
      postingIds: ['p-1', 'p-2'],
      reason: 'MATCH_IN_PROGRESS',
    });
  });

  it('defaults malformed filters to {}', () => {
    expect(toSearchRunDto(searchRun({ filters: 'remote' })).filters).toEqual(
      {},
    );
  });
});

describe('toMatchRunDto', () => {
  function matchRun(overrides: Partial<JobMatchRun> = {}): JobMatchRun {
    return {
      id: 'mrun-1',
      auth0_user_id: 'auth0|user-1',
      status: 'running',
      origin: 'manual',
      lane: 'bulk',
      queue_seq: 7,
      search_run_id: null,
      estimated_cost_cents: null,
      selection: null,
      posting_ids: ['p-1', 'p-2', 'p-3'],
      total: 3,
      scored: 1,
      skipped: [
        { postingId: 'p-3', reason: 'EXTRACTION_FAILED' },
        { postingId: 'p-9', reason: 'GONE' },
      ],
      free: false,
      usage: [],
      cached_jobs: 1,
      cost_cents: null,
      prompt_tokens: 0,
      completion_tokens: 0,
      charged_at: null,
      charge_error: null,
      error: null,
      lease_expires_at: new Date('2026-10-08T10:01:00.000Z'),
      started_at: new Date('2026-10-08T10:00:00.000Z'),
      finished_at: null,
      created_at: new Date('2026-10-08T09:59:59.000Z'),
      updated_at: new Date('2026-10-08T10:00:10.000Z'),
      ...overrides,
    };
  }

  it('reports progress with a null charge while active', () => {
    expect(toMatchRunDto(matchRun(), 4)).toEqual({
      id: 'mrun-1',
      status: 'running',
      origin: 'manual',
      lane: 'bulk',
      queuePosition: null,
      estimatedCostCents: null,
      searchRunId: null,
      free: false,
      postingIds: ['p-1', 'p-2', 'p-3'],
      total: 3,
      scored: 1,
      skipped: [{ postingId: 'p-3', reason: 'EXTRACTION_FAILED' }],
      charge: null,
      error: null,
      createdAt: '2026-10-08T09:59:59.000Z',
      startedAt: '2026-10-08T10:00:00.000Z',
      finishedAt: null,
    });
  });

  it('reports the stored charge of a terminal paid run', () => {
    const dto = toMatchRunDto(
      matchRun({
        status: 'completed',
        scored: 2,
        cost_cents: new Prisma.Decimal('1.2345'),
        prompt_tokens: 1200,
        completion_tokens: 300,
        finished_at: new Date('2026-10-08T10:00:30.000Z'),
      }),
    );

    expect(dto.charge).toEqual({
      free: false,
      costCents: 1.2345,
      promptTokens: 1200,
      completionTokens: 300,
      jobsMatched: 2,
      cachedJobs: 1,
      freeMatchUsed: false,
    });
  });

  it('reports costCents 0 for a free run and an uncharged failed run', () => {
    expect(
      toMatchRunDto(
        matchRun({
          status: 'completed',
          free: true,
          cost_cents: new Prisma.Decimal('0.5'),
        }),
      ).charge,
    ).toMatchObject({ free: true, costCents: 0 });
    expect(
      toMatchRunDto(matchRun({ status: 'failed', error: 'INTERRUPTED' })),
    ).toMatchObject({
      error: 'INTERRUPTED',
      charge: { free: false, costCents: 0 },
    });
  });

  it.each([
    ['scored a job', { scored: 1 }, true],
    [
      'scored nothing but used tokens',
      {
        scored: 0,
        usage: [
          { model: 'quality-model', promptTokens: 9, completionTokens: 1 },
        ],
      },
      true,
    ],
    ['used nothing (the free match was given back)', { scored: 0 }, false],
    [
      'recorded only malformed usage',
      { scored: 0, usage: [{ model: 'quality-model' }] },
      false,
    ],
  ])(
    'reports freeMatchUsed of a terminal free run that %s',
    (_label, overrides: Partial<JobMatchRun>, used) => {
      expect(
        toMatchRunDto(
          matchRun({ status: 'completed', free: true, ...overrides }),
        ).charge?.freeMatchUsed,
      ).toBe(used);
    },
  );

  it('reports the queue fields of a queued paid auto run', () => {
    expect(
      toMatchRunDto(
        matchRun({
          status: 'queued',
          origin: 'auto',
          lane: 'bulk',
          search_run_id: 'srun-1',
          estimated_cost_cents: new Prisma.Decimal('12.5'),
          started_at: null,
          lease_expires_at: null,
        }),
        2,
      ),
    ).toMatchObject({
      status: 'queued',
      origin: 'auto',
      lane: 'bulk',
      queuePosition: 2,
      estimatedCostCents: 12.5,
      searchRunId: 'srun-1',
      charge: null,
    });
  });

  it('reports a card run and hides the reservation of a free run', () => {
    expect(
      toMatchRunDto(matchRun({ origin: 'card', lane: 'single' })),
    ).toMatchObject({ origin: 'card', lane: 'single' });
    expect(toMatchRunDto(matchRun({ origin: 'refresh' })).origin).toBe(
      'refresh',
    );
    expect(
      toMatchRunDto(
        matchRun({ free: true, estimated_cost_cents: new Prisma.Decimal(3) }),
      ).estimatedCostCents,
    ).toBeNull();
    expect(
      toMatchRunDto(matchRun({ origin: 'robot', lane: 'fast' })),
    ).toMatchObject({ origin: 'manual', lane: 'bulk' });
  });

  it.each(['CANCELLED', 'AUTO_SCORE_OFF', 'EXPIRED'])(
    'reports a cancelled run (%s) as terminal with its charge',
    (error) => {
      expect(
        toMatchRunDto(
          matchRun({
            status: 'cancelled',
            error,
            scored: 0,
            cost_cents: new Prisma.Decimal(0),
          }),
          1,
        ),
      ).toMatchObject({
        status: 'cancelled',
        error,
        queuePosition: null,
        charge: { free: false, costCents: 0, jobsMatched: 0 },
      });
    },
  );

  it('reports INSUFFICIENT_BALANCE failures and the new skip reasons', () => {
    expect(
      toMatchRunDto(
        matchRun({
          status: 'failed',
          error: 'INSUFFICIENT_BALANCE',
          skipped: [
            { postingId: 'p-1', reason: 'INSUFFICIENT_BALANCE' },
            { postingId: 'p-2', reason: 'HIDDEN' },
          ],
        }),
      ),
    ).toMatchObject({
      error: 'INSUFFICIENT_BALANCE',
      skipped: [
        { postingId: 'p-1', reason: 'INSUFFICIENT_BALANCE' },
        { postingId: 'p-2', reason: 'HIDDEN' },
      ],
    });
  });

  it('reports COST_LIMIT failures and skips', () => {
    expect(
      toMatchRunDto(
        matchRun({
          status: 'failed',
          error: 'COST_LIMIT',
          skipped: [{ postingId: 'p-1', reason: 'COST_LIMIT' }],
        }),
      ),
    ).toMatchObject({
      error: 'COST_LIMIT',
      skipped: [{ postingId: 'p-1', reason: 'COST_LIMIT' }],
    });
  });

  it('reports freeMatchUsed false for a paid run that scored jobs', () => {
    expect(
      toMatchRunDto(matchRun({ status: 'completed', scored: 3 })).charge
        ?.freeMatchUsed,
    ).toBe(false);
  });
});
