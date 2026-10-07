import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import {
  DashboardSearchRequestDto,
  MatchRequestDto,
  SuggestQueriesRequestDto,
  TailorCvRequestDto,
} from './dashboard-requests.dto';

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
  const paths = (list: ValidationError[], prefix = ''): string[] =>
    list.flatMap((error) => {
      const path = `${prefix}${error.property}`;
      return error.children?.length
        ? paths(error.children, `${path}.`)
        : [path];
    });
  return { value, errors: paths(errors) };
}

describe('DashboardSearchRequestDto', () => {
  it('accepts a full request and trims queries', async () => {
    const { value, errors } = await check(DashboardSearchRequestDto, {
      queries: ['  react developer  ', 'vue'],
      filters: { remote: 'false', salaryMin: 90000, matchTier: 'moderate' },
      sort: 'date',
      page: '2',
      limit: 10,
      refresh: 'false',
    });

    expect(errors).toEqual([]);
    expect(value.queries).toEqual(['react developer', 'vue']);
    expect(value.filters?.remote).toBe(false);
    expect(value.page).toBe(2);
    expect(value.refresh).toBe(false);
  });

  it.each([
    ['no queries', { queries: [] }, 'queries'],
    ['11 queries', { queries: Array(11).fill('react') }, 'queries'],
    ['a 1-char query after trimming', { queries: [' a '] }, 'queries'],
    ['a 201-char query', { queries: ['x'.repeat(201)] }, 'queries'],
    ['an unknown sort', { queries: ['react'], sort: 'salary' }, 'sort'],
    ['page 51', { queries: ['react'], page: 51 }, 'page'],
    ['limit 0', { queries: ['react'], limit: 0 }, 'limit'],
    [
      'a bad nested filter',
      { queries: ['react'], filters: { matchTier: 'great' } },
      'filters.matchTier',
    ],
    ['an unknown key', { queries: ['react'], userId: 'x' }, 'userId'],
  ])('rejects %s', async (_label, plain, field) => {
    const { errors } = await check(DashboardSearchRequestDto, plain);
    expect(errors).toContain(field);
  });
});

describe('SuggestQueriesRequestDto', () => {
  it('accepts an empty list', async () => {
    const { errors } = await check(SuggestQueriesRequestDto, {
      existingQueries: [],
    });
    expect(errors).toEqual([]);
  });

  it('rejects more than 20 queries and blank entries', async () => {
    expect(
      (
        await check(SuggestQueriesRequestDto, {
          existingQueries: Array(21).fill('react'),
        })
      ).errors,
    ).toContain('existingQueries');
    expect(
      (await check(SuggestQueriesRequestDto, { existingQueries: ['  '] }))
        .errors,
    ).toContain('existingQueries');
  });
});

describe('MatchRequestDto', () => {
  it('accepts refs and parses expectFree', async () => {
    const { value, errors } = await check(MatchRequestDto, {
      jobs: [{ source: 'fixture', jobId: 'fx-01' }],
      expectFree: 'false',
    });

    expect(errors).toEqual([]);
    expect(value.expectFree).toBe(false);
  });

  it.each([
    ['no refs', { jobs: [] }, 'jobs'],
    [
      '51 refs',
      { jobs: Array(51).fill({ source: 'fixture', jobId: 'fx-01' }) },
      'jobs',
    ],
    [
      'an invalid source',
      { jobs: [{ source: 'Fixture!', jobId: 'fx-01' }] },
      'jobs.0.source',
    ],
    [
      'a control character in the id',
      { jobs: [{ source: 'fixture', jobId: 'fx\u0000' }] },
      'jobs.0.jobId',
    ],
  ])('rejects %s', async (_label, plain, field) => {
    const { errors } = await check(MatchRequestDto, plain);
    expect(errors).toContain(field);
  });
});

describe('TailorCvRequestDto', () => {
  it('accepts a template with a trimmed name', async () => {
    const { value, errors } = await check(TailorCvRequestDto, {
      templateId: '6f1c2f4e-8d2b-4c55-9a51-1d3c5b7e9f01',
      cvName: '  My CV  ',
    });

    expect(errors).toEqual([]);
    expect(value.cvName).toBe('My CV');
  });

  it.each([
    ['a non-uuid templateId', { templateId: 'abc' }, 'templateId'],
    ['a non-uuid cvId', { cvId: '42' }, 'cvId'],
    ['a 121-char name', { cvName: 'x'.repeat(121) }, 'cvName'],
  ])('rejects %s', async (_label, plain, field) => {
    const { errors } = await check(TailorCvRequestDto, plain);
    expect(errors).toContain(field);
  });
});
