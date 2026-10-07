import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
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
