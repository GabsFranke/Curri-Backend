import { readFileSync } from 'fs';
import { join } from 'path';
import { createProviderRegistry } from './provider-registry.factory';
import { FixtureJobProvider } from './fixture.provider';
import { HimalayasProvider } from './himalayas.provider';

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

// The Himalayas provider is never asked to search here; a stand-in with its
// source and listing terms avoids constructing an HTTP client.
const himalayas = {
  source: 'himalayas',
  attributionName: 'Himalayas',
  syndicationAllowed: false,
} as HimalayasProvider;
const fixture = new FixtureJobProvider();

describe('createProviderRegistry', () => {
  beforeEach(() => {
    mockWarn.mockClear();
  });

  it('registers Himalayas by default', () => {
    expect(createProviderRegistry(himalayas, fixture, {}).getSources()).toEqual(
      ['himalayas'],
    );
  });

  it('never registers JSearch, even with JSEARCH_API_KEY set', () => {
    const registry = createProviderRegistry(himalayas, fixture, {
      JSEARCH_API_KEY: 'k',
      JOBS_FIXTURE_PROVIDER: 'true',
    });

    expect(registry.getSources()).toEqual(['himalayas', 'fixture']);
    expect(registry.get('jsearch')).toBeUndefined();
  });

  it('keeps JSearch out of the module and the factory (no code path reaches it)', () => {
    for (const file of [
      'provider-registry.factory.ts',
      '../jobs-shared.module.ts',
    ]) {
      const source = readFileSync(join(__dirname, file), 'utf8');
      expect(source).not.toMatch(/import[^;]*jsearch\.provider/);
    }
  });

  it('only describes Himalayas when JOBS_HIMALAYAS_DISABLED=true, keeping its listing terms', () => {
    const registry = createProviderRegistry(himalayas, fixture, {
      JOBS_HIMALAYAS_DISABLED: 'true',
      JOBS_FIXTURE_PROVIDER: 'true',
    });

    expect(registry.getSources()).toEqual(['fixture']);
    expect(registry.get('himalayas')).toBeUndefined();
    expect(registry.getListingTerms('himalayas')).toEqual({
      attributionName: 'Himalayas',
      syndicationAllowed: false,
    });
  });

  it.each(['false', '1', 'TRUE', ''])(
    'ignores JOBS_HIMALAYAS_DISABLED=%s',
    (value: string) => {
      expect(
        createProviderRegistry(himalayas, fixture, {
          JOBS_HIMALAYAS_DISABLED: value,
        }).getSources(),
      ).toEqual(['himalayas']);
    },
  );

  it('registers the fixture provider when JOBS_FIXTURE_PROVIDER=true outside production', () => {
    const registry = createProviderRegistry(himalayas, fixture, {
      JOBS_HIMALAYAS_DISABLED: 'true',
      JOBS_FIXTURE_PROVIDER: 'true',
      NODE_ENV: 'development',
    });

    expect(registry.getSources()).toEqual(['fixture']);
    expect(registry.get('fixture')).toBe(fixture);
  });

  it('registers Himalayas before the fixture provider when both are enabled', () => {
    const registry = createProviderRegistry(himalayas, fixture, {
      JOBS_FIXTURE_PROVIDER: 'true',
    });

    expect(registry.getSources()).toEqual(['himalayas', 'fixture']);
  });

  it.each(['false', '1', 'TRUE', undefined])(
    'ignores JOBS_FIXTURE_PROVIDER=%s',
    (value: string | undefined) => {
      const registry = createProviderRegistry(himalayas, fixture, {
        JOBS_FIXTURE_PROVIDER: value,
      });

      expect(registry.getSources()).toEqual(['himalayas']);
    },
  );

  it('refuses the fixture provider in production and warns', () => {
    const registry = createProviderRegistry(himalayas, fixture, {
      JOBS_FIXTURE_PROVIDER: 'true',
      NODE_ENV: 'production',
    });

    expect(registry.getSources()).toEqual(['himalayas']);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('ignored in production'),
    );
  });

  it('warns when no provider ends up registered', () => {
    const registry = createProviderRegistry(himalayas, fixture, {
      JOBS_HIMALAYAS_DISABLED: 'true',
    });

    expect(registry.getAll()).toEqual([]);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('No job providers registered'),
    );
  });
});
