import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  BuildQueriesRequestDto,
  PutSearchDraftRequestDto,
  SuggestQueriesRequestDto,
} from '../dashboard/draft/dto/draft.dto';
import {
  FeedQueryDto,
  TailorCvRequestDto,
} from '../dashboard/feed/dto/feed.dto';
import {
  FiltersSelectionDto,
  IdsSelectionDto,
  MatchEstimateRequestDto,
  OutdatedSelectionDto,
  StacksSelectionDto,
  StartMatchRunRequestDto,
  StartSearchRunRequestDto,
  TopSelectionDto,
} from '../dashboard/runs/dto/runs.dto';
import { PutScoreSettingsRequestDto } from '../dashboard/settings/dto/score-settings.dto';
import { CreateSavedSearchRequestDto } from '../dashboard/saved/dto/saved-search.dto';
import { JobRefDto } from './job-ref.dto';
import { JobSearchFiltersDto } from './job-search-filters.dto';

/** Mirrors the global ValidationPipe options in `main.ts`. */
async function check<T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
): Promise<{ value: T; errors: string[] }> {
  const value = plainToInstance(cls, plain, {
    enableImplicitConversion: true,
  });
  const errors = await validate(value, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { value, errors: errors.map((error) => error.property) };
}

describe('JobSearchFiltersDto', () => {
  it.each([
    [false, false],
    ['false', false],
    [true, true],
    ['true', true],
  ])('parses remote %p as %p', async (remote, expected) => {
    const { value, errors } = await check(JobSearchFiltersDto, { remote });

    expect(errors).toEqual([]);
    expect(value.remote).toBe(expected);
  });

  it('accepts a full valid filter set', async () => {
    const { value, errors } = await check(JobSearchFiltersDto, {
      remote: true,
      employmentTypes: ['FULLTIME', 'CONTRACTOR'],
      seniorities: ['entry', 'mid'],
      maxYearsExperience: 4,
      salaryMin: 100000,
      salaryRequired: 'true',
      datePosted: '2weeks',
      hideStale: true,
      hideViewed: 'false',
      hideApplied: true,
      matchTiers: ['strong', 'unscored'],
      titleIncludes: ['Frontend'],
      titleExcludes: ['Senior', 'Lead'],
      keywordIncludes: ['React'],
      keywordExcludes: ['.net', 'c++'],
      companies: ['Acme, Inc.'],
      excludeCompanies: ['Globex'],
      locations: ['Lisbon'],
      sources: ['fixture', 'jsearch'],
    });

    expect(errors).toEqual([]);
    expect(value).toMatchObject({
      salaryMin: 100000,
      salaryRequired: true,
      hideViewed: false,
      matchTiers: ['strong', 'unscored'],
      companies: ['Acme, Inc.'],
    });
  });

  it('accepts an empty object and empty lists', async () => {
    expect((await check(JobSearchFiltersDto, {})).errors).toEqual([]);
    expect(
      (await check(JobSearchFiltersDto, { titleIncludes: [], seniorities: [] }))
        .errors,
    ).toEqual([]);
  });

  it('trims and collapses terms and drops case-insensitive repeats (first spelling kept)', async () => {
    const { value, errors } = await check(JobSearchFiltersDto, {
      titleExcludes: [
        '  Senior ',
        'senior',
        'Staff   Engineer',
        'LEAD',
        'lead',
      ],
    });

    expect(errors).toEqual([]);
    expect(value.titleExcludes).toEqual(['Senior', 'Staff Engineer', 'LEAD']);
  });

  it('cleans control characters out of terms and reads an empty int as absent', async () => {
    const { value, errors } = await check(JobSearchFiltersDto, {
      companies: ['Acme\u0000Corp', '\u007fGlobex'],
      salaryMin: '',
      maxYearsExperience: '',
    });

    expect(errors).toEqual([]);
    expect(value.companies).toEqual(['Acme Corp', 'Globex']);
    expect(value.salaryMin).toBeUndefined();
    expect(value.maxYearsExperience).toBeUndefined();
  });

  it('uppercases eligibleCountries, drops repeats and parses excludeWorldwide', async () => {
    const { value, errors } = await check(JobSearchFiltersDto, {
      eligibleCountries: ['ar', ' BR ', 'AR'],
      excludeWorldwide: 'true',
    });

    expect(errors).toEqual([]);
    expect(value.eligibleCountries).toEqual(['AR', 'BR']);
    expect(value.excludeWorldwide).toBe(true);
  });

  it('parses includeUnknownReach', async () => {
    const { value, errors } = await check(JobSearchFiltersDto, {
      eligibleCountries: ['ar'],
      includeUnknownReach: 'true',
    });

    expect(errors).toEqual([]);
    expect(value.includeUnknownReach).toBe(true);
  });

  it('accepts 20 terms once 21 items are deduplicated', async () => {
    const terms = Array.from({ length: 20 }, (_v, i) => `term ${i}`);

    const { value, errors } = await check(JobSearchFiltersDto, {
      locations: [...terms, 'TERM 0'],
    });

    expect(errors).toEqual([]);
    expect(value.locations).toHaveLength(20);
  });

  it.each([
    ['remote', 'yes'],
    ['salaryMin', -1],
    ['salaryMin', 1.5],
    ['salaryMin', 1_000_000_000_001],
    ['salaryRequired', 'maybe'],
    ['hideStale', 1],
    ['maxYearsExperience', -1],
    ['maxYearsExperience', 21],
    ['maxYearsExperience', 2.5],
    ['datePosted', 'year'],
    ['employmentTypes', 'FULLTIME'],
    ['employmentTypes', ['TEMP']],
    ['seniorities', ['guru']],
    ['matchTiers', ['great']],
    ['matchTiers', 'strong'],
    ['titleIncludes', 'React'],
    ['titleIncludes', ['   ']],
    ['titleIncludes', ['\u0000']],
    ['companies', ['x'.repeat(61)]],
    ['keywordExcludes', [42]],
    ['locations', Array.from({ length: 21 }, (_v, i) => `city ${i}`)],
    ['sources', 'fixture'],
    ['sources', ['Bad Source']],
    ['sources', Array.from({ length: 11 }, (_v, i) => `s${i}`)],
    ['eligibleCountries', 'AR'],
    ['eligibleCountries', ['ZZ']],
    ['eligibleCountries', ['Argentina']],
    ['eligibleCountries', [7]],
    [
      'eligibleCountries',
      ['AR', 'BR', 'CL', 'PE', 'UY', 'PY', 'BO', 'CO', 'EC', 'VE', 'MX'],
    ],
    ['excludeWorldwide', 'yes'],
    ['includeUnknownReach', 'yes'],
    ['matchTier', 'strong'],
    ['age', 'all'],
    ['unknownKey', 1],
  ])('rejects %s = %p', async (property, raw) => {
    const { errors } = await check(JobSearchFiltersDto, { [property]: raw });

    expect(errors).toContain(property);
  });
});

describe('JobRefDto', () => {
  it.each([['fx-01'], ['Ab/c+d=='], ['café-42']])(
    'accepts job id %p',
    async (jobId) => {
      expect(
        (await check(JobRefDto, { source: 'fixture', jobId })).errors,
      ).toEqual([]);
    },
  );

  it.each([
    ['source', { source: 'Fixture', jobId: 'a' }],
    ['source', { source: '1abc', jobId: 'a' }],
    ['source', { source: `a${'b'.repeat(32)}`, jobId: 'a' }],
    ['jobId', { source: 'fixture', jobId: '' }],
    ['jobId', { source: 'fixture', jobId: 'x'.repeat(513) }],
    ['jobId', { source: 'fixture', jobId: 'a\u0007b' }],
    ['jobId', { source: 'fixture', jobId: 'a\u0085b' }],
  ])('rejects an invalid %s', async (property, plain) => {
    expect((await check(JobRefDto, plain)).errors).toContain(property);
  });
});

const UUID_A = '0b6f0b8e-3a2c-4d1e-9f00-000000000001';
const UUID_B = '0b6f0b8e-3a2c-4d1e-9f00-000000000002';

describe('FeedQueryDto', () => {
  it('parses a full query string', async () => {
    const { value, errors } = await check(FeedQueryDto, {
      view: 'saved',
      sort: 'match',
      page: '2',
      limit: '50',
      remote: 'false',
      salaryMin: '90000',
      salaryRequired: 'true',
      maxYearsExperience: '0',
      datePosted: 'day',
      hideStale: 'true',
      hideViewed: 'false',
      hideApplied: 'true',
      employmentTypes: 'FULLTIME, INTERN',
      seniorities: 'entry,mid',
      matchTiers: 'weak,unscored',
      sources: 'jsearch, fixture',
      titleIncludes: 'Frontend',
      titleExcludes: ['Senior', ' lead '],
      keywordIncludes: ['React', 'react'],
      keywordExcludes: '.net',
      companies: 'Acme, Inc.',
      excludeCompanies: ['Globex'],
      locations: ['São   Paulo'],
      eligibleCountries: 'ar, BR,AR',
      excludeWorldwide: 'true',
      includeUnknownReach: 'true',
    });

    expect(errors).toEqual([]);
    expect(value).toEqual({
      view: 'saved',
      sort: 'match',
      page: 2,
      limit: 50,
      remote: false,
      salaryMin: 90000,
      salaryRequired: true,
      maxYearsExperience: 0,
      datePosted: 'day',
      hideStale: true,
      hideViewed: false,
      hideApplied: true,
      employmentTypes: ['FULLTIME', 'INTERN'],
      seniorities: ['entry', 'mid'],
      matchTiers: ['weak', 'unscored'],
      sources: ['jsearch', 'fixture'],
      titleIncludes: ['Frontend'],
      titleExcludes: ['Senior', 'lead'],
      keywordIncludes: ['React'],
      keywordExcludes: ['.net'],
      companies: ['Acme, Inc.'],
      excludeCompanies: ['Globex'],
      locations: ['São Paulo'],
      eligibleCountries: ['AR', 'BR'],
      excludeWorldwide: true,
      includeUnknownReach: true,
    });
  });

  it('reads an empty salaryMin or maxYearsExperience as absent', async () => {
    const { value, errors } = await check(FeedQueryDto, {
      salaryMin: '',
      maxYearsExperience: '',
    });

    expect(errors).toEqual([]);
    expect(value.salaryMin).toBeUndefined();
    expect(value.maxYearsExperience).toBeUndefined();
  });

  it('turns control characters in terms into spaces', async () => {
    const { value, errors } = await check(FeedQueryDto, {
      titleExcludes: ['Senior\u0000Lead', '\tLead\u001f'],
    });

    expect(errors).toEqual([]);
    expect(value.titleExcludes).toEqual(['Senior Lead', 'Lead']);
  });

  it('wraps a single free-text key and never splits it on commas', async () => {
    const { value, errors } = await check(FeedQueryDto, {
      companies: 'Acme, Inc.',
    });

    expect(errors).toEqual([]);
    expect(value.companies).toEqual(['Acme, Inc.']);
  });

  it('accepts an empty query', async () => {
    expect((await check(FeedQueryDto, {})).errors).toEqual([]);
  });

  it('parses stack and keeps stackKey as sent', async () => {
    const { value, errors } = await check(FeedQueryDto, {
      stack: 'true',
      stackKey: 'epam systems',
    });

    expect(errors).toEqual([]);
    expect(value).toEqual({ stack: true, stackKey: 'epam systems' });
    expect((await check(FeedQueryDto, { stack: 'false' })).value.stack).toBe(
      false,
    );
  });

  it.each([
    ['view', 'archived'],
    ['sort', 'date'],
    ['page', '0'],
    ['page', '51'],
    ['limit', '51'],
    ['limit', 'abc'],
    ['remote', 'yes'],
    ['salaryMin', '-1'],
    ['salaryMin', '1000000000001'],
    ['sources', 'Bad Source'],
    ['sources', Array.from({ length: 11 }, (_v, i) => `s${i}`).join(',')],
    ['matchTiers', 'great'],
    ['matchTiers', 'strong,great'],
    ['employmentTypes', 'FULLTIME,TEMP'],
    ['seniorities', 'guru'],
    ['maxYearsExperience', '21'],
    ['maxYearsExperience', 'abc'],
    ['datePosted', 'year'],
    ['salaryRequired', 'yes'],
    ['hideStale', '1'],
    ['hideViewed', 'on'],
    ['hideApplied', 'TRUE'],
    ['titleIncludes', ''],
    ['titleExcludes', ['ok', '  ']],
    ['companies', 'x'.repeat(61)],
    ['locations', Array.from({ length: 21 }, (_v, i) => `city ${i}`)],
    ['eligibleCountries', 'AR,ZZ'],
    ['eligibleCountries', 'AR,BR,CL,PE,UY,PY,BO,CO,EC,VE,MX'],
    ['excludeWorldwide', '1'],
    ['includeUnknownReach', '1'],
    ['stack', 'yes'],
    ['stack', '1'],
    ['stackKey', ''],
    ['stackKey', ['acme', 'globex']],
    ['matchTier', 'strong'],
    ['age', 'all'],
    ['postingId', UUID_A],
  ])('rejects %s = %p', async (property, raw) => {
    expect((await check(FeedQueryDto, { [property]: raw })).errors).toContain(
      property,
    );
  });
});

describe('PutSearchDraftRequestDto', () => {
  it('trims queries and accepts an empty list', async () => {
    const { value, errors } = await check(PutSearchDraftRequestDto, {
      queries: ['  react developer ', 'go'],
      filters: { remote: true },
      sort: 'posted',
    });

    expect(errors).toEqual([]);
    expect(value.queries).toEqual(['react developer', 'go']);
    expect(
      (await check(PutSearchDraftRequestDto, { queries: [] })).errors,
    ).toEqual([]);
  });

  it('turns control characters in queries into spaces', async () => {
    const { value, errors } = await check(PutSearchDraftRequestDto, {
      queries: ['react\u0000developer\u0007'],
    });

    expect(errors).toEqual([]);
    expect(value.queries).toEqual(['react developer']);
  });

  it('uppercases locations, drops repeats, and leaves them absent when not sent', async () => {
    const { value, errors } = await check(PutSearchDraftRequestDto, {
      queries: [],
      locations: ['ar', ' br', 'AR', 'cl'],
    });

    expect(errors).toEqual([]);
    expect(value.locations).toEqual(['AR', 'BR', 'CL']);
    expect(
      (await check(PutSearchDraftRequestDto, { queries: [] })).value.locations,
    ).toBeUndefined();
    expect(
      (await check(PutSearchDraftRequestDto, { queries: [], locations: [] }))
        .errors,
    ).toEqual([]);
  });

  it.each([
    ['queries', {}],
    ['queries', { queries: ['x'] }],
    ['queries', { queries: ['\u0000\u0000\u0000'] }],
    ['queries', { queries: ['y'.repeat(201)] }],
    ['queries', { queries: Array.from({ length: 11 }, (_v, i) => `q${i}`) }],
    ['filters', { queries: [], filters: { remote: 'yes' } }],
    ['filters', { queries: [], filters: { matchTier: 'strong' } }],
    ['filters', { queries: [], filters: { titleExcludes: ['x'.repeat(61)] } }],
    ['sort', { queries: [], sort: 'date' }],
    ['locations', { queries: [], locations: 'AR' }],
    ['locations', { queries: [], locations: ['ZZ'] }],
    ['locations', { queries: [], locations: ['Argentina'] }],
    ['locations', { queries: [], locations: ['AR', 'BR', 'CL', 'PE'] }],
    ['locations', { queries: [], locations: [null] }],
    ['aiQueryKeys', { queries: [], aiQueryKeys: ['react'] }],
    ['aiQueryReasons', { queries: [], aiQueryReasons: { react: 'Fits.' } }],
  ])('rejects an invalid %s', async (property, plain) => {
    expect((await check(PutSearchDraftRequestDto, plain)).errors).toContain(
      property,
    );
  });
});

describe('BuildQueriesRequestDto', () => {
  it('accepts seed, replace or nothing and rejects other modes', async () => {
    expect((await check(BuildQueriesRequestDto, {})).errors).toEqual([]);
    expect(
      (await check(BuildQueriesRequestDto, { mode: 'replace' })).errors,
    ).toEqual([]);
    expect(
      (await check(BuildQueriesRequestDto, { mode: 'append' })).errors,
    ).toContain('mode');
  });
});

describe('SuggestQueriesRequestDto', () => {
  it('takes no request, a blank one, or up to 300 characters, trimmed', async () => {
    expect((await check(SuggestQueriesRequestDto, {})).errors).toEqual([]);
    expect(
      (await check(SuggestQueriesRequestDto, { request: '   ' })).value.request,
    ).toBe('');
    const { value, errors } = await check(SuggestQueriesRequestDto, {
      request: `  ${'a'.repeat(300)}  `,
    });
    expect(errors).toEqual([]);
    expect(value.request).toBe('a'.repeat(300));
  });

  it('rejects a longer request, a non-string and unknown fields', async () => {
    expect(
      (await check(SuggestQueriesRequestDto, { request: 'a'.repeat(301) }))
        .errors,
    ).toContain('request');
    expect(
      (await check(SuggestQueriesRequestDto, { request: ['a', 'b'] })).errors,
    ).toContain('request');
    expect(
      (await check(SuggestQueriesRequestDto, { prompt: 'x' })).errors,
    ).toContain('prompt');
  });
});

describe('StartSearchRunRequestDto', () => {
  it('parses the boolean flags', async () => {
    const { value, errors } = await check(StartSearchRunRequestDto, {
      refresh: 'true',
      autoFreeMatch: false,
    });

    expect(errors).toEqual([]);
    expect(value).toEqual({ refresh: true, autoFreeMatch: false });
  });
});

describe('StartMatchRunRequestDto', () => {
  it('accepts 1 to 50 posting uuids and expectFree', async () => {
    const { value, errors } = await check(StartMatchRunRequestDto, {
      postingIds: [UUID_A, UUID_B],
      expectFree: 'true',
    });

    expect(errors).toEqual([]);
    expect(value.expectFree).toBe(true);
  });

  it.each([
    ['postingIds', { postingIds: [] }],
    ['postingIds', { postingIds: ['fx-01'] }],
    ['postingIds', { postingIds: Array.from({ length: 51 }, () => UUID_A) }],
    ['expectFree', { postingIds: [UUID_A], expectFree: 'maybe' }],
    ['jobs', { postingIds: [UUID_A], jobs: [] }],
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: -1 }],
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: 1.23456 }],
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: 'lots' }],
    // Numbers JavaScript writes with an exponent.
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: 1e-7 }],
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: 5e-324 }],
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: 1e21 }],
    ['maxCostCents', { postingIds: [UUID_A], maxCostCents: 1_000_000 }],
  ])('rejects an invalid %s', async (property, plain) => {
    expect((await check(StartMatchRunRequestDto, plain)).errors).toContain(
      property,
    );
  });

  it.each([12.3456, 0, 0.0001, 999_999.9999, '7.5'])(
    'accepts a maxCostCents of %p (up to 4 decimals, at most the largest balance)',
    async (maxCostCents) => {
      const { value, errors } = await check(StartMatchRunRequestDto, {
        selection: { kind: 'ids', postingIds: [UUID_A] },
        maxCostCents,
      });

      expect(errors).toEqual([]);
      expect(value.maxCostCents).toBe(Number(maxCostCents));
    },
  );

  it('accepts each selection kind as its own class', async () => {
    const ids = await check(StartMatchRunRequestDto, {
      selection: { kind: 'ids', postingIds: [UUID_A, UUID_B] },
    });
    const filters = await check(StartMatchRunRequestDto, {
      selection: {
        kind: 'filters',
        filters: { remote: 'true', matchTiers: ['strong'] },
        view: 'saved',
      },
    });
    const top = await check(StartMatchRunRequestDto, {
      selection: { kind: 'top', n: '200' },
    });

    expect([ids.errors, filters.errors, top.errors]).toEqual([[], [], []]);
    expect(ids.value.selection).toBeInstanceOf(IdsSelectionDto);
    expect(filters.value.selection).toBeInstanceOf(FiltersSelectionDto);
    expect(filters.value.selection).toMatchObject({
      kind: 'filters',
      filters: { remote: true, matchTiers: ['strong'] },
      view: 'saved',
    });
    expect(top.value.selection).toBeInstanceOf(TopSelectionDto);
    expect(top.value.selection).toEqual({ kind: 'top', n: 200 });
  });

  it('accepts an outdated selection, with or without reasons', async () => {
    const all = await check(StartMatchRunRequestDto, {
      selection: { kind: 'outdated' },
      maxCostCents: 0,
    });
    const scorer = await check(StartMatchRunRequestDto, {
      selection: { kind: 'outdated', reasons: ['scorer'] },
    });

    expect([all.errors, scorer.errors]).toEqual([[], []]);
    expect(all.value.selection).toBeInstanceOf(OutdatedSelectionDto);
    expect(scorer.value.selection).toEqual({
      kind: 'outdated',
      reasons: ['scorer'],
    });
  });

  it('accepts an outdated selection with the filters and the view, matchTiers included', async () => {
    const filtered = await check(StartMatchRunRequestDto, {
      selection: {
        kind: 'outdated',
        filters: { remote: true, matchTiers: ['strong', 'moderate'] },
        view: 'saved',
      },
    });

    expect(filtered.errors).toEqual([]);
    expect(filtered.value.selection).toBeInstanceOf(OutdatedSelectionDto);
    expect(filtered.value.selection).toEqual({
      kind: 'outdated',
      filters: { remote: true, matchTiers: ['strong', 'moderate'] },
      view: 'saved',
    });
  });

  it('accepts a stacks selection of 1 to 50 keys with the filters and the sort', async () => {
    const one = await check(StartMatchRunRequestDto, {
      selection: {
        kind: 'stacks',
        stackKeys: ['mercado libre'],
        filters: { remote: 'true', matchTiers: ['unscored'] },
        view: 'all',
        sort: 'posted',
      },
    });
    const fifty = await check(MatchEstimateRequestDto, {
      selection: {
        kind: 'stacks',
        stackKeys: Array.from({ length: 50 }, (_v, i) => `company ${i}`),
        filters: {},
        view: 'all',
        sort: 'found',
      },
    });

    expect([one.errors, fifty.errors]).toEqual([[], []]);
    expect(one.value.selection).toBeInstanceOf(StacksSelectionDto);
    expect(one.value.selection).toEqual({
      kind: 'stacks',
      stackKeys: ['mercado libre'],
      filters: { remote: true, matchTiers: ['unscored'] },
      view: 'all',
      sort: 'posted',
    });
  });

  it.each([
    ['an unknown kind', { kind: 'all' }],
    ['no kind', { postingIds: [UUID_A] }],
    [
      'no stack key',
      {
        kind: 'stacks',
        stackKeys: [],
        filters: {},
        view: 'all',
        sort: 'found',
      },
    ],
    [
      'more stack keys than a feed page',
      {
        kind: 'stacks',
        stackKeys: Array.from({ length: 51 }, (_v, i) => `company ${i}`),
        filters: {},
        view: 'all',
        sort: 'found',
      },
    ],
    [
      'a stacks view other than all',
      {
        kind: 'stacks',
        stackKeys: ['acme'],
        filters: {},
        view: 'saved',
        sort: 'found',
      },
    ],
    [
      'an empty stack key',
      {
        kind: 'stacks',
        stackKeys: [''],
        filters: {},
        view: 'all',
        sort: 'found',
      },
    ],
    [
      'a stack key that is not a string',
      {
        kind: 'stacks',
        stackKeys: [7],
        filters: {},
        view: 'all',
        sort: 'found',
      },
    ],
    [
      'stacks without a sort',
      { kind: 'stacks', stackKeys: ['acme'], filters: {}, view: 'all' },
    ],
    [
      'stacks with an unknown sort',
      {
        kind: 'stacks',
        stackKeys: ['acme'],
        filters: {},
        view: 'all',
        sort: 'date',
      },
    ],
    [
      'stacks without filters',
      { kind: 'stacks', stackKeys: ['acme'], view: 'all', sort: 'found' },
    ],
    [
      'stacks without a view',
      { kind: 'stacks', stackKeys: ['acme'], filters: {}, sort: 'found' },
    ],
    ['n of 0', { kind: 'top', n: 0 }],
    ['n above 200', { kind: 'top', n: 201 }],
    ['a fractional n', { kind: 'top', n: 2.5 }],
    ['ids of another kind', { kind: 'top', n: 5, postingIds: [UUID_A] }],
    ['filters without filters', { kind: 'filters', view: 'all' }],
    ['filters without a view', { kind: 'filters', filters: {} }],
    ['an unknown view', { kind: 'filters', filters: {}, view: 'mine' }],
    ['an invalid filter', { kind: 'top', n: 5, filters: { remote: 'yes' } }],
    ['an unknown filter', { kind: 'top', n: 5, filters: { colour: 'red' } }],
    ['no ids', { kind: 'ids', postingIds: [] }],
    ['too many ids', { kind: 'ids', postingIds: Array(51).fill(UUID_A) }],
    [
      'an unknown outdated reason',
      { kind: 'outdated', reasons: ['description'] },
    ],
    ['no outdated reason', { kind: 'outdated', reasons: [] }],
    ['an unknown outdated view', { kind: 'outdated', view: 'mine' }],
    [
      'an invalid outdated filter',
      { kind: 'outdated', filters: { remote: 'yes' } },
    ],
  ])('rejects a selection with %s', async (_name, selection) => {
    expect(
      (await check(StartMatchRunRequestDto, { selection })).errors,
    ).toContain('selection');
  });

  it('rejects a selection that is not an object', async () => {
    for (const selection of ['ids', 7, [{ kind: 'top', n: 1 }]]) {
      expect(
        (await check(MatchEstimateRequestDto, { selection })).errors,
      ).toContain('selection');
    }
  });

  it('shares the estimate body rules', async () => {
    expect(
      (await check(MatchEstimateRequestDto, { postingIds: [UUID_A] })).errors,
    ).toEqual([]);
    expect(
      (
        await check(MatchEstimateRequestDto, {
          postingIds: [UUID_A],
          expectFree: true,
        })
      ).errors,
    ).toContain('expectFree');
  });
});

describe('PutScoreSettingsRequestDto', () => {
  it('accepts either field, each within its bounds', async () => {
    for (const plain of [
      { autoScore: false },
      { limitCents: 10 },
      { limitCents: 500 },
      { autoScore: true, limitCents: 250 },
    ]) {
      expect((await check(PutScoreSettingsRequestDto, plain)).errors).toEqual(
        [],
      );
    }
  });

  it.each([
    ['limitCents', { limitCents: 9 }],
    ['limitCents', { limitCents: 501 }],
    ['limitCents', { limitCents: 12.5 }],
    ['autoScore', { autoScore: 'off' }],
    ['limit', { limit: 100 }],
  ])('rejects an invalid %s', async (property, plain) => {
    expect((await check(PutScoreSettingsRequestDto, plain)).errors).toContain(
      property,
    );
  });
});

describe('TailorCvRequestDto', () => {
  it('accepts a template target with a trimmed name and forceNew', async () => {
    const { value, errors } = await check(TailorCvRequestDto, {
      templateId: UUID_A,
      cvName: '  My CV  ',
      forceNew: 'true',
    });

    expect(errors).toEqual([]);
    expect(value).toEqual({
      templateId: UUID_A,
      cvName: 'My CV',
      forceNew: true,
    });
  });

  it.each([
    ['templateId', { templateId: 'tpl-1' }],
    ['cvId', { cvId: 'cv-1' }],
    ['cvName', { cvName: '   ' }],
    ['forceNew', { forceNew: 'yes' }],
  ])('rejects an invalid %s', async (property, plain) => {
    expect((await check(TailorCvRequestDto, plain)).errors).toContain(property);
  });
});

describe('CreateSavedSearchRequestDto', () => {
  it('trims the name and takes nothing else', async () => {
    const { value, errors } = await check(CreateSavedSearchRequestDto, {
      name: '  Remote React  ',
    });

    expect(errors).toEqual([]);
    expect(value.name).toBe('Remote React');
    expect(
      (
        await check(CreateSavedSearchRequestDto, {
          name: 'n',
          queries: ['react'],
        })
      ).errors,
    ).toContain('queries');
  });

  it.each([[''], ['   '], ['x'.repeat(81)]])(
    'rejects the name %p',
    async (name) => {
      expect(
        (await check(CreateSavedSearchRequestDto, { name })).errors,
      ).toContain('name');
    },
  );
});
