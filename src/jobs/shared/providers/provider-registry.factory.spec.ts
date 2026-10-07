import { createProviderRegistry } from './provider-registry.factory';
import { FixtureJobProvider } from './fixture.provider';
import { JSearchProvider } from './jsearch.provider';

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

// The JSearch provider is never asked to search here; a source-only stand-in
// avoids constructing an HTTP client.
const jsearch = { source: 'jsearch' } as JSearchProvider;
const fixture = new FixtureJobProvider();

describe('createProviderRegistry', () => {
  beforeEach(() => {
    mockWarn.mockClear();
  });

  it('registers JSearch only when JSEARCH_API_KEY is set', () => {
    expect(
      createProviderRegistry(jsearch, fixture, {
        JSEARCH_API_KEY: 'k',
      }).getSources(),
    ).toEqual(['jsearch']);
    expect(
      createProviderRegistry(jsearch, fixture, {
        JSEARCH_API_KEY: '',
      }).getSources(),
    ).toEqual([]);
  });

  it('registers the fixture provider when JOBS_FIXTURE_PROVIDER=true outside production', () => {
    const registry = createProviderRegistry(jsearch, fixture, {
      JOBS_FIXTURE_PROVIDER: 'true',
      NODE_ENV: 'development',
    });

    expect(registry.getSources()).toEqual(['fixture']);
    expect(registry.get('fixture')).toBe(fixture);
  });

  it('registers JSearch before the fixture provider when both are enabled', () => {
    const registry = createProviderRegistry(jsearch, fixture, {
      JSEARCH_API_KEY: 'k',
      JOBS_FIXTURE_PROVIDER: 'true',
    });

    expect(registry.getSources()).toEqual(['jsearch', 'fixture']);
  });

  it.each(['false', '1', 'TRUE', undefined])(
    'ignores JOBS_FIXTURE_PROVIDER=%s',
    (value: string | undefined) => {
      const registry = createProviderRegistry(jsearch, fixture, {
        JSEARCH_API_KEY: 'k',
        JOBS_FIXTURE_PROVIDER: value,
      });

      expect(registry.getSources()).toEqual(['jsearch']);
    },
  );

  it('refuses the fixture provider in production and warns', () => {
    const registry = createProviderRegistry(jsearch, fixture, {
      JSEARCH_API_KEY: 'k',
      JOBS_FIXTURE_PROVIDER: 'true',
      NODE_ENV: 'production',
    });

    expect(registry.getSources()).toEqual(['jsearch']);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('ignored in production'),
    );
  });

  it('warns when no provider ends up registered', () => {
    const registry = createProviderRegistry(jsearch, fixture, {});

    expect(registry.getAll()).toEqual([]);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('No job providers registered'),
    );
  });
});
