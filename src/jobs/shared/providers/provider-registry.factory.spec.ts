import { readFileSync } from 'fs';
import { join } from 'path';
import { createProviderRegistry } from './provider-registry.factory';
import { CareerjetProvider } from './careerjet.provider';
import { FantasticJobsProvider } from './fantastic-jobs.provider';
import { FixtureJobProvider } from './fixture.provider';
import { HimalayasProvider } from './himalayas.provider';
import { JobicyProvider } from './jobicy.provider';

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: (...args: unknown[]) => mockLog(...args),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

// The job boards are never asked to search here; stand-ins with their
// source and listing terms avoid constructing HTTP clients.
const himalayas = {
  source: 'himalayas',
  attributionName: 'Himalayas',
  syndicationAllowed: false,
} as HimalayasProvider;
const jobicy = {
  source: 'jobicy',
  attributionName: 'Jobicy',
  syndicationAllowed: false,
} as JobicyProvider;
const fantastic = {
  source: 'fantastic',
  syndicationAllowed: false,
  publicBoard: false,
} as FantasticJobsProvider;
const careerjet = {
  source: 'careerjet',
  attributionName: 'Careerjet',
  syndicationAllowed: false,
  requiresClient: true,
} as CareerjetProvider;
const fixture = new FixtureJobProvider();
const mockLog = jest.fn();

describe('createProviderRegistry', () => {
  beforeEach(() => {
    mockWarn.mockClear();
    mockLog.mockClear();
  });

  describe('Careerjet', () => {
    const configured = {
      CAREERJET_API_KEY: 'key',
      CAREERJET_REFERER: 'https://curri-ai.com/jobs',
    };

    it('is registered after the job boards when its key and referrer are set', () => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        { ...configured, JOBS_FIXTURE_PROVIDER: 'true' },
      );

      expect(registry.getSources()).toEqual([
        'himalayas',
        'jobicy',
        'careerjet',
        'fixture',
      ]);
    });

    it('is only described without a key', () => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        { CAREERJET_REFERER: 'https://curri-ai.com/jobs' },
      );

      expect(registry.get('careerjet')).toBeUndefined();
      expect(registry.getListingTerms('careerjet')).toEqual({
        attributionName: 'Careerjet',
        syndicationAllowed: false,
      });
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('warns and stays unregistered without a referrer', () => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        { CAREERJET_API_KEY: 'key', CAREERJET_REFERER: ' ' },
      );

      expect(registry.get('careerjet')).toBeUndefined();
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('CAREERJET_REFERER'),
      );
    });

    it('is only described when JOBS_CAREERJET_DISABLED=true', () => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        { ...configured, JOBS_CAREERJET_DISABLED: 'true' },
      );

      expect(registry.get('careerjet')).toBeUndefined();
      expect(registry.getListingTerms('careerjet').attributionName).toBe(
        'Careerjet',
      );
    });
  });

  describe('Fantastic.jobs', () => {
    it('is built but disabled by default, and says so at startup', () => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        { FANTASTICJOBS_API_KEY: 'key' },
      );

      expect(registry.getSources()).toEqual(['himalayas', 'jobicy']);
      expect(registry.get('fantastic')).toBeUndefined();
      expect(registry.getListingTerms('fantastic')).toEqual({
        attributionName: null,
        syndicationAllowed: false,
      });
      expect(mockLog).toHaveBeenCalledWith(
        expect.stringContaining(
          'Fantastic.jobs provider is built but disabled',
        ),
      );
    });

    it('stays disabled when enabled without a key', () => {
      for (const key of [undefined, '', '  ']) {
        const registry = createProviderRegistry(
          himalayas,
          jobicy,
          fantastic,
          careerjet,
          fixture,
          { JOBS_FANTASTIC_ENABLED: 'true', FANTASTICJOBS_API_KEY: key },
        );

        expect(registry.get('fantastic')).toBeUndefined();
      }
      expect(mockLog).toHaveBeenCalledWith(
        expect.stringContaining('needs FANTASTICJOBS_API_KEY'),
      );
    });

    it('is registered after Jobicy when enabled with a key', () => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        {
          JOBS_FANTASTIC_ENABLED: 'true',
          FANTASTICJOBS_API_KEY: 'key',
          JOBS_FIXTURE_PROVIDER: 'true',
        },
      );

      expect(registry.getSources()).toEqual([
        'himalayas',
        'jobicy',
        'fantastic',
        'fixture',
      ]);
      expect(mockLog).toHaveBeenCalledWith(
        'Fantastic.jobs provider enabled (JOBS_FANTASTIC_ENABLED=true)',
      );
    });

    it.each(['false', '1', 'TRUE', ''])(
      'ignores JOBS_FANTASTIC_ENABLED=%s',
      (value: string) => {
        expect(
          createProviderRegistry(
            himalayas,
            jobicy,
            fantastic,
            careerjet,
            fixture,
            {
              JOBS_FANTASTIC_ENABLED: value,
              FANTASTICJOBS_API_KEY: 'key',
            },
          ).getSources(),
        ).toEqual(['himalayas', 'jobicy']);
      },
    );
  });

  it('registers Himalayas, then Jobicy, by default', () => {
    expect(
      createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        {},
      ).getSources(),
    ).toEqual(['himalayas', 'jobicy']);
  });

  it('never registers JSearch, even with JSEARCH_API_KEY set', () => {
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JSEARCH_API_KEY: 'k',
        JOBS_FIXTURE_PROVIDER: 'true',
      },
    );

    expect(registry.getSources()).toEqual(['himalayas', 'jobicy', 'fixture']);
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
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JOBS_HIMALAYAS_DISABLED: 'true',
        JOBS_FIXTURE_PROVIDER: 'true',
      },
    );

    expect(registry.getSources()).toEqual(['jobicy', 'fixture']);
    expect(registry.get('himalayas')).toBeUndefined();
    expect(registry.getListingTerms('himalayas')).toEqual({
      attributionName: 'Himalayas',
      syndicationAllowed: false,
    });
  });

  it('only describes Jobicy when JOBS_JOBICY_DISABLED=true, keeping its listing terms', () => {
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JOBS_JOBICY_DISABLED: 'true',
      },
    );

    expect(registry.getSources()).toEqual(['himalayas']);
    expect(registry.get('jobicy')).toBeUndefined();
    expect(registry.getListingTerms('jobicy')).toEqual({
      attributionName: 'Jobicy',
      syndicationAllowed: false,
    });
  });

  it.each(['false', '1', 'TRUE', ''])(
    'ignores JOBS_HIMALAYAS_DISABLED=%s',
    (value: string) => {
      expect(
        createProviderRegistry(
          himalayas,
          jobicy,
          fantastic,
          careerjet,
          fixture,
          {
            JOBS_HIMALAYAS_DISABLED: value,
          },
        ).getSources(),
      ).toEqual(['himalayas', 'jobicy']);
    },
  );

  it.each(['false', '1', 'TRUE', ''])(
    'ignores JOBS_JOBICY_DISABLED=%s',
    (value: string) => {
      expect(
        createProviderRegistry(
          himalayas,
          jobicy,
          fantastic,
          careerjet,
          fixture,
          {
            JOBS_JOBICY_DISABLED: value,
          },
        ).getSources(),
      ).toEqual(['himalayas', 'jobicy']);
    },
  );

  it('registers the fixture provider when JOBS_FIXTURE_PROVIDER=true outside production', () => {
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JOBS_HIMALAYAS_DISABLED: 'true',
        JOBS_JOBICY_DISABLED: 'true',
        JOBS_FIXTURE_PROVIDER: 'true',
        NODE_ENV: 'development',
      },
    );

    expect(registry.getSources()).toEqual(['fixture']);
    expect(registry.get('fixture')).toBe(fixture);
  });

  it('registers the job boards before the fixture provider when all are enabled', () => {
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JOBS_FIXTURE_PROVIDER: 'true',
      },
    );

    expect(registry.getSources()).toEqual(['himalayas', 'jobicy', 'fixture']);
  });

  it.each(['false', '1', 'TRUE', undefined])(
    'ignores JOBS_FIXTURE_PROVIDER=%s',
    (value: string | undefined) => {
      const registry = createProviderRegistry(
        himalayas,
        jobicy,
        fantastic,
        careerjet,
        fixture,
        {
          JOBS_FIXTURE_PROVIDER: value,
        },
      );

      expect(registry.getSources()).toEqual(['himalayas', 'jobicy']);
    },
  );

  it('refuses the fixture provider in production and warns', () => {
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JOBS_FIXTURE_PROVIDER: 'true',
        NODE_ENV: 'production',
      },
    );

    expect(registry.getSources()).toEqual(['himalayas', 'jobicy']);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('ignored in production'),
    );
  });

  it('warns when no provider ends up registered', () => {
    const registry = createProviderRegistry(
      himalayas,
      jobicy,
      fantastic,
      careerjet,
      fixture,
      {
        JOBS_HIMALAYAS_DISABLED: 'true',
        JOBS_JOBICY_DISABLED: 'true',
      },
    );

    expect(registry.getAll()).toEqual([]);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('No job providers registered'),
    );
  });
});
