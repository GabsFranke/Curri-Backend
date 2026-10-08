import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  BuildQueriesRequestDto,
  PutSearchDraftRequestDto,
} from '../dashboard/draft/dto/draft.dto';
import {
  defaultFeedAge,
  FeedQueryDto,
  TailorCvRequestDto,
} from '../dashboard/feed/dto/feed.dto';
import {
  MatchEstimateRequestDto,
  StartMatchRunRequestDto,
  StartSearchRunRequestDto,
} from '../dashboard/runs/dto/runs.dto';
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
      salaryMin: 100000,
      sources: ['fixture', 'jsearch'],
      matchTier: 'strong',
    });

    expect(errors).toEqual([]);
    expect(value).toMatchObject({ salaryMin: 100000, matchTier: 'strong' });
  });

  it('accepts an empty object', async () => {
    expect((await check(JobSearchFiltersDto, {})).errors).toEqual([]);
  });

  it.each([
    ['remote', 'yes'],
    ['salaryMin', -1],
    ['salaryMin', 1.5],
    ['sources', 'fixture'],
    ['sources', ['Bad Source']],
    ['sources', Array.from({ length: 11 }, (_v, i) => `s${i}`)],
    ['matchTier', 'great'],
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
      sources: 'jsearch, fixture',
      matchTier: 'strong',
      age: 'fresh',
    });

    expect(errors).toEqual([]);
    expect(value).toEqual({
      view: 'saved',
      sort: 'match',
      page: 2,
      limit: 50,
      remote: false,
      salaryMin: 90000,
      sources: ['jsearch', 'fixture'],
      matchTier: 'strong',
      age: 'fresh',
    });
  });

  it('accepts an empty query', async () => {
    expect((await check(FeedQueryDto, {})).errors).toEqual([]);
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
    ['sources', 'Bad Source'],
    ['sources', Array.from({ length: 11 }, (_v, i) => `s${i}`).join(',')],
    ['matchTier', 'great'],
    ['age', 'old'],
    ['postingId', UUID_A],
  ])('rejects %s = %p', async (property, raw) => {
    expect((await check(FeedQueryDto, { [property]: raw })).errors).toContain(
      property,
    );
  });

  it('uses the default age of the view', () => {
    expect(defaultFeedAge('all')).toBe('default');
    expect(defaultFeedAge('saved')).toBe('all');
    expect(defaultFeedAge('hidden')).toBe('all');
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

  it.each([
    ['queries', {}],
    ['queries', { queries: ['x'] }],
    ['queries', { queries: ['y'.repeat(201)] }],
    ['queries', { queries: Array.from({ length: 11 }, (_v, i) => `q${i}`) }],
    ['filters', { queries: [], filters: { remote: 'yes' } }],
    ['sort', { queries: [], sort: 'date' }],
    ['aiQueryKeys', { queries: [], aiQueryKeys: ['react'] }],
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
    ['postingIds', {}],
    ['postingIds', { postingIds: [] }],
    ['postingIds', { postingIds: ['fx-01'] }],
    ['postingIds', { postingIds: Array.from({ length: 51 }, () => UUID_A) }],
    ['expectFree', { postingIds: [UUID_A], expectFree: 'maybe' }],
    ['jobs', { postingIds: [UUID_A], jobs: [] }],
  ])('rejects an invalid %s', async (property, plain) => {
    expect((await check(StartMatchRunRequestDto, plain)).errors).toContain(
      property,
    );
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
