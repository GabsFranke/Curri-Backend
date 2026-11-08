import { readFileSync } from 'fs';
import { join } from 'path';
import {
  RegistryProviders,
  createProviderRegistry,
} from './provider-registry.factory';
import { AshbyProvider } from './ats/ashby.provider';
import { GreenhouseProvider } from './ats/greenhouse.provider';
import { LeverProvider } from './ats/lever.provider';
import { SmartRecruitersProvider } from './ats/smartrecruiters.provider';
import { CareerjetProvider } from './careerjet.provider';
import { FantasticJobsProvider } from './deprecated/fantastic-jobs.provider';
import { FixtureJobProvider } from './fixture.provider';
import { HimalayasProvider } from './himalayas.provider';
import { JobicyProvider } from './jobicy.provider';
import { JobvenProvider } from './jobven.provider';
import { BingJobsProvider } from './openwebninja/bing-jobs.provider';
import { GlassdoorProvider } from './openwebninja/glassdoor.provider';
import { GoogleJobsProvider } from './openwebninja/google-jobs.provider';
import { IndeedProvider } from './openwebninja/indeed.provider';
import { LinkedInProvider } from './openwebninja/linkedin.provider';
import { MonsterProvider } from './openwebninja/monster.provider';
import { ZipRecruiterProvider } from './openwebninja/ziprecruiter.provider';
import { ReedProvider } from './reed.provider';
import { RemoteOkProvider } from './remoteok.provider';
import { SerpApiProvider } from './serpapi.provider';
import { TheirStackProvider } from './theirstack.provider';
import { WorkableProvider } from './workable.provider';

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: (...args: unknown[]) => mockLog(...args),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

// The sources are never asked to search here; stand-ins with their
// source and listing terms avoid constructing HTTP clients.
const providers: RegistryProviders = {
  greenhouse: {
    source: 'greenhouse',
    syndicationAllowed: true,
  } as GreenhouseProvider,
  lever: { source: 'lever', syndicationAllowed: true } as LeverProvider,
  ashby: { source: 'ashby', syndicationAllowed: true } as AshbyProvider,
  smartRecruiters: {
    source: 'smartrecruiters',
    syndicationAllowed: false,
  } as SmartRecruitersProvider,
  himalayas: {
    source: 'himalayas',
    attributionName: 'Himalayas',
    syndicationAllowed: false,
  } as HimalayasProvider,
  jobicy: {
    source: 'jobicy',
    attributionName: 'Jobicy',
    syndicationAllowed: false,
  } as JobicyProvider,
  remoteOk: {
    source: 'remoteok',
    attributionName: 'Remote OK',
    syndicationAllowed: true,
  } as RemoteOkProvider,
  workable: {
    source: 'workable',
    attributionName: 'Workable',
    syndicationAllowed: false,
  } as WorkableProvider,
  theirStack: {
    source: 'theirstack',
    syndicationAllowed: true,
    publicBoard: false,
  } as TheirStackProvider,
  careerjet: {
    source: 'careerjet',
    attributionName: 'Careerjet',
    syndicationAllowed: true,
    requiresClient: true,
  } as CareerjetProvider,
  jobven: {
    source: 'jobven',
    syndicationAllowed: false,
    publicBoard: false,
  } as JobvenProvider,
  reed: {
    source: 'reed',
    attributionName: 'Reed',
    syndicationAllowed: false,
    publicBoard: false,
  } as ReedProvider,
  serpApi: {
    source: 'serpapi',
    syndicationAllowed: false,
    publicBoard: false,
  } as SerpApiProvider,
  indeed: {
    source: 'indeed',
    syndicationAllowed: false,
    publicBoard: false,
  } as IndeedProvider,
  linkedIn: {
    source: 'linkedin',
    syndicationAllowed: false,
    publicBoard: false,
  } as LinkedInProvider,
  googleJobs: {
    source: 'googlejobs',
    syndicationAllowed: false,
    publicBoard: false,
  } as GoogleJobsProvider,
  bingJobs: {
    source: 'bing',
    syndicationAllowed: false,
    publicBoard: false,
  } as BingJobsProvider,
  monster: {
    source: 'monster',
    syndicationAllowed: false,
    publicBoard: false,
  } as MonsterProvider,
  glassdoor: {
    source: 'glassdoor',
    syndicationAllowed: false,
    publicBoard: false,
  } as GlassdoorProvider,
  zipRecruiter: {
    source: 'ziprecruiter',
    syndicationAllowed: false,
    publicBoard: false,
  } as ZipRecruiterProvider,
  fantastic: {
    source: 'fantastic',
    syndicationAllowed: false,
    publicBoard: false,
  } as FantasticJobsProvider,
  fixture: new FixtureJobProvider(),
};
const mockLog = jest.fn();

/** The free sources in registration order: switch, source, log label. */
const FREE_SOURCES = [
  ['JOBS_GREENHOUSE_DISABLED', 'greenhouse', 'Greenhouse'],
  ['JOBS_LEVER_DISABLED', 'lever', 'Lever'],
  ['JOBS_ASHBY_DISABLED', 'ashby', 'Ashby'],
  ['JOBS_SMARTRECRUITERS_DISABLED', 'smartrecruiters', 'SmartRecruiters'],
  ['JOBS_HIMALAYAS_DISABLED', 'himalayas', 'Himalayas'],
  ['JOBS_JOBICY_DISABLED', 'jobicy', 'Jobicy'],
  ['JOBS_REMOTEOK_DISABLED', 'remoteok', 'RemoteOK'],
  ['JOBS_WORKABLE_DISABLED', 'workable', 'Workable'],
] as const;

/** Every free source id, in registration order. */
const FREE = FREE_SOURCES.map(([, source]) => source);

/** The free sources whose terms allow syndication or say nothing about it. */
const SYNDICATED_FREE: ReadonlySet<string> = new Set([
  'greenhouse',
  'lever',
  'ashby',
  'remoteok',
]);

/** The OpenWeb Ninja sources in registration order: switch, source, log label. */
const OPENWEBNINJA_SOURCES = [
  ['JOBS_INDEED_DISABLED', 'indeed', 'Indeed'],
  ['JOBS_LINKEDIN_DISABLED', 'linkedin', 'LinkedIn'],
  ['JOBS_GOOGLEJOBS_DISABLED', 'googlejobs', 'Google Jobs (OpenWeb Ninja)'],
  ['JOBS_BING_DISABLED', 'bing', 'Bing Jobs'],
  ['JOBS_MONSTER_DISABLED', 'monster', 'Monster'],
  ['JOBS_GLASSDOOR_DISABLED', 'glassdoor', 'Glassdoor'],
  ['JOBS_ZIPRECRUITER_DISABLED', 'ziprecruiter', 'ZipRecruiter'],
] as const;

/** Every OpenWeb Ninja source id, in registration order. */
const OPENWEBNINJA = OPENWEBNINJA_SOURCES.map(([, source]) => source);

/** An environment with every free source switched off. */
const NO_FREE_SOURCES = Object.fromEntries(
  FREE_SOURCES.map(([flag]) => [flag, 'true']),
);

/** The registry built from `env` with the stand-ins. */
function build(env: NodeJS.ProcessEnv) {
  return createProviderRegistry(providers, env);
}

describe('createProviderRegistry', () => {
  beforeEach(() => {
    mockWarn.mockClear();
    mockLog.mockClear();
  });

  it('registers the free sources by default: company feeds, then job boards', () => {
    expect(build({}).getSources()).toEqual([
      'greenhouse',
      'lever',
      'ashby',
      'smartrecruiters',
      'himalayas',
      'jobicy',
      'remoteok',
      'workable',
    ]);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('registers every source in precedence order when all are configured', () => {
    const registry = build({
      THEIRSTACK_API_KEY: 'key',
      CAREERJET_API_KEY: 'key',
      CAREERJET_REFERER: 'https://curri-ai.com/jobs',
      JOBVEN_API_KEY: 'key',
      REED_API_KEY: 'key',
      SERPAPI_API_KEY: 'key',
      OPENWEBNINJA_API_KEY: 'key',
      JOBS_FIXTURE_PROVIDER: 'true',
    });

    expect(registry.getSources()).toEqual([
      ...FREE,
      'theirstack',
      'careerjet',
      'jobven',
      'reed',
      'serpapi',
      ...OPENWEBNINJA,
      'fixture',
    ]);
    expect(registry.get('serpapi')).toBe(providers.serpApi);
    expect(registry.get('theirstack')).toBe(providers.theirStack);
    expect(registry.get('jobven')).toBe(providers.jobven);
    expect(registry.get('reed')).toBe(providers.reed);
  });

  describe.each(FREE_SOURCES)('%s', (flag, source, label) => {
    it(`only describes ${label} when true, keeping its listing terms, and logs it`, () => {
      const registry = build({ [flag]: 'true' });

      expect(registry.getSources()).toEqual(
        FREE.filter((free) => free !== source),
      );
      expect(registry.get(source)).toBeUndefined();
      // A source Curri does not read is not syndicated, whatever its terms.
      expect(registry.getListingTerms(source).syndicationAllowed).toBe(false);
      expect(mockLog).toHaveBeenCalledWith(
        `${label} job provider disabled (${flag}=true)`,
      );
    });

    it.each(['false', '1', 'TRUE', ''])('is ignored when %p', (value) => {
      expect(build({ [flag]: value }).getSources()).toEqual(FREE);
      expect(mockLog).not.toHaveBeenCalledWith(
        expect.stringContaining('disabled'),
      );
    });
  });

  it('keeps the attribution of a disabled job board, no longer syndicated', () => {
    const registry = build({ JOBS_REMOTEOK_DISABLED: 'true' });

    expect(registry.getListingTerms('remoteok')).toEqual({
      attributionName: 'Remote OK',
      syndicationAllowed: false,
    });
  });

  it('syndicates the registered public-board sources whose terms allow it or say nothing', () => {
    const registry = build({
      THEIRSTACK_API_KEY: 'key',
      CAREERJET_API_KEY: 'key',
      CAREERJET_REFERER: 'https://curri-ai.com/jobs',
    });

    const syndicated = registry
      .getSources()
      .filter((source) => registry.getListingTerms(source).syndicationAllowed);
    expect(syndicated).toEqual([...SYNDICATED_FREE, 'careerjet']);
    // TheirStack's terms allow it, but its jobs are off the public board.
    expect(registry.get('theirstack')).toBe(providers.theirStack);
    expect(registry.getListingTerms('theirstack').syndicationAllowed).toBe(
      false,
    );
  });

  describe.each([
    ['SerpApi', 'serpapi', 'SERPAPI_API_KEY', 'JOBS_SERPAPI_DISABLED', null],
    [
      'TheirStack',
      'theirstack',
      'THEIRSTACK_API_KEY',
      'JOBS_THEIRSTACK_DISABLED',
      null,
    ],
    ['Jobven', 'jobven', 'JOBVEN_API_KEY', 'JOBS_JOBVEN_DISABLED', null],
    ['Reed', 'reed', 'REED_API_KEY', 'JOBS_REED_DISABLED', 'Reed'],
  ])('%s', (label, source, keyVar, flag, attributionName) => {
    it('is registered after the free sources when its key is set', () => {
      expect(build({ [keyVar]: 'key' }).getSources()).toEqual([
        ...FREE,
        source,
      ]);
    });

    it.each([undefined, '', '  '])(
      'is only described, keeping its listing terms, logged without a warning, when the key is %p',
      (key) => {
        const registry = build({ [keyVar]: key });

        expect(registry.get(source)).toBeUndefined();
        // Not read, so not syndicated (TheirStack's terms would allow it).
        expect(registry.getListingTerms(source)).toEqual({
          attributionName,
          syndicationAllowed: false,
        });
        expect(registry.getSources()).toEqual(FREE);
        expect(mockWarn).not.toHaveBeenCalled();
        expect(mockLog).toHaveBeenCalledWith(
          `${label} not registered: ${keyVar} is not set`,
        );
      },
    );

    it('logs nothing about its key when the key is set', () => {
      build({ [keyVar]: 'key' });

      expect(mockLog).not.toHaveBeenCalledWith(
        expect.stringContaining(`${label} not registered`),
      );
    });

    it(`is only described, and logged, when ${flag}=true even with its key`, () => {
      const registry = build({ [keyVar]: 'key', [flag]: 'true' });

      expect(registry.get(source)).toBeUndefined();
      expect(registry.getSources()).toEqual(FREE);
      expect(mockLog).toHaveBeenCalledWith(
        `${label} job provider disabled (${flag}=true)`,
      );
    });

    it.each(['false', '1', 'TRUE', ''])(`ignores ${flag}=%p`, (value) => {
      expect(build({ [keyVar]: 'key', [flag]: value }).getSources()).toContain(
        source,
      );
    });
  });

  describe('OpenWeb Ninja sources', () => {
    it('registers all seven after the other keyed sources when OPENWEBNINJA_API_KEY is set', () => {
      const registry = build({ OPENWEBNINJA_API_KEY: 'key' });

      expect(registry.getSources()).toEqual([...FREE, ...OPENWEBNINJA]);
      expect(registry.get('indeed')).toBe(providers.indeed);
      expect(registry.get('ziprecruiter')).toBe(providers.zipRecruiter);
      expect(mockLog).not.toHaveBeenCalledWith(
        expect.stringContaining('OpenWeb Ninja'),
      );
    });

    it.each([undefined, '', '  '])(
      'only describes all seven, keeping their listing terms, with one log line, when the key is %p',
      (key) => {
        const registry = build({ OPENWEBNINJA_API_KEY: key });

        expect(registry.getSources()).toEqual(FREE);
        for (const source of OPENWEBNINJA) {
          expect(registry.get(source)).toBeUndefined();
          expect(registry.getListingTerms(source)).toEqual({
            attributionName: null,
            syndicationAllowed: false,
          });
        }
        expect(mockWarn).not.toHaveBeenCalled();
        expect(
          mockLog.mock.calls.filter(([line]) =>
            String(line).includes('OpenWeb Ninja sources'),
          ),
        ).toHaveLength(1);
        expect(mockLog).toHaveBeenCalledWith(
          'OpenWeb Ninja sources (Indeed, LinkedIn, Google Jobs (OpenWeb Ninja), Bing Jobs, Monster, Glassdoor, ZipRecruiter) not registered: OPENWEBNINJA_API_KEY is not set',
        );
      },
    );

    describe.each(OPENWEBNINJA_SOURCES)('%s', (flag, source, label) => {
      it(`only describes ${label}, and logs it, when true even with the key`, () => {
        const registry = build({ OPENWEBNINJA_API_KEY: 'key', [flag]: 'true' });

        expect(registry.get(source)).toBeUndefined();
        expect(registry.getSources()).toEqual([
          ...FREE,
          ...OPENWEBNINJA.filter((each) => each !== source),
        ]);
        expect(registry.getListingTerms(source).syndicationAllowed).toBe(false);
        expect(mockLog).toHaveBeenCalledWith(
          `${label} job provider disabled (${flag}=true)`,
        );
      });

      it.each(['false', '1', 'TRUE', ''])(`ignores ${flag}=%p`, (value) => {
        expect(
          build({ OPENWEBNINJA_API_KEY: 'key', [flag]: value }).getSources(),
        ).toContain(source);
      });
    });
  });

  describe('Careerjet', () => {
    const configured = {
      CAREERJET_API_KEY: 'key',
      CAREERJET_REFERER: 'https://curri-ai.com/jobs',
    };

    it('is registered after the free sources when its key and referrer are set', () => {
      const registry = build({ ...configured, JOBS_FIXTURE_PROVIDER: 'true' });

      expect(registry.getSources()).toEqual([...FREE, 'careerjet', 'fixture']);
    });

    it('is only described without a key', () => {
      const registry = build({
        CAREERJET_REFERER: 'https://curri-ai.com/jobs',
      });

      expect(registry.get('careerjet')).toBeUndefined();
      expect(registry.getListingTerms('careerjet')).toEqual({
        attributionName: 'Careerjet',
        syndicationAllowed: false,
      });
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('warns and stays unregistered without a referrer', () => {
      const registry = build({
        CAREERJET_API_KEY: 'key',
        CAREERJET_REFERER: ' ',
      });

      expect(registry.get('careerjet')).toBeUndefined();
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('CAREERJET_REFERER'),
      );
    });

    it('is only described when JOBS_CAREERJET_DISABLED=true', () => {
      const registry = build({
        ...configured,
        JOBS_CAREERJET_DISABLED: 'true',
      });

      expect(registry.get('careerjet')).toBeUndefined();
      expect(registry.getListingTerms('careerjet').attributionName).toBe(
        'Careerjet',
      );
    });
  });

  describe('Fantastic.jobs (deprecated)', () => {
    it('is only described, keeping its listing terms, whatever the environment', () => {
      const registry = build({
        JOBS_FANTASTIC_ENABLED: 'true',
        FANTASTICJOBS_API_KEY: 'key',
        JOBS_FIXTURE_PROVIDER: 'true',
      });

      expect(registry.getSources()).toEqual([...FREE, 'fixture']);
      expect(registry.get('fantastic')).toBeUndefined();
      expect(registry.getListingTerms('fantastic')).toEqual({
        attributionName: null,
        syndicationAllowed: false,
      });
    });

    it('logs nothing about it at startup', () => {
      build({ FANTASTICJOBS_API_KEY: 'key' });

      expect(JSON.stringify(mockLog.mock.calls)).not.toMatch(/fantastic/i);
      expect(mockWarn).not.toHaveBeenCalled();
    });
  });

  it('never registers JSearch, even with JSEARCH_API_KEY set', () => {
    const registry = build({
      JSEARCH_API_KEY: 'k',
      JOBS_FIXTURE_PROVIDER: 'true',
    });

    expect(registry.getSources()).toEqual([...FREE, 'fixture']);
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

  it('registers the fixture provider when JOBS_FIXTURE_PROVIDER=true outside production', () => {
    const registry = build({
      ...NO_FREE_SOURCES,
      JOBS_FIXTURE_PROVIDER: 'true',
      NODE_ENV: 'development',
    });

    expect(registry.getSources()).toEqual(['fixture']);
    expect(registry.get('fixture')).toBe(providers.fixture);
  });

  it('registers the free sources before the fixture provider', () => {
    expect(build({ JOBS_FIXTURE_PROVIDER: 'true' }).getSources()).toEqual([
      ...FREE,
      'fixture',
    ]);
  });

  it.each(['false', '1', 'TRUE', undefined])(
    'ignores JOBS_FIXTURE_PROVIDER=%s',
    (value: string | undefined) => {
      expect(build({ JOBS_FIXTURE_PROVIDER: value }).getSources()).toEqual(
        FREE,
      );
    },
  );

  it('refuses the fixture provider in production and warns', () => {
    const registry = build({
      JOBS_FIXTURE_PROVIDER: 'true',
      NODE_ENV: 'production',
    });

    expect(registry.getSources()).toEqual(FREE);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('ignored in production'),
    );
  });

  it('warns when no provider ends up registered, naming the switches and keys', () => {
    const registry = build(NO_FREE_SOURCES);

    expect(registry.getAll()).toEqual([]);
    expect(mockWarn).toHaveBeenCalledTimes(1);
    const [warning] = mockWarn.mock.calls[0] as [string];
    expect(warning).toContain('No job providers registered');
    for (const name of [
      'JOBS_<NAME>_DISABLED',
      'Greenhouse',
      'Workable',
      'THEIRSTACK_API_KEY',
      'JOBVEN_API_KEY',
      'REED_API_KEY',
      'SERPAPI_API_KEY',
      'OPENWEBNINJA_API_KEY',
      'CAREERJET_API_KEY',
      'JOBS_FIXTURE_PROVIDER=true',
    ]) {
      expect(warning).toContain(name);
    }
  });
});
