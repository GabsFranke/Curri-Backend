import { LoggerService } from '../../../logger/logger.service';
import { JobProvider } from '../../interfaces/job-provider.interface';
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
import { ProviderRegistry } from './provider-registry';
import { ReedProvider } from './reed.provider';
import { RemoteOkProvider } from './remoteok.provider';
import { SerpApiProvider } from './serpapi.provider';
import { TheirStackProvider } from './theirstack.provider';
import { WorkableProvider } from './workable.provider';

/** Every provider {@link createProviderRegistry} registers or describes. */
export interface RegistryProviders {
  greenhouse: GreenhouseProvider;
  lever: LeverProvider;
  ashby: AshbyProvider;
  smartRecruiters: SmartRecruitersProvider;
  himalayas: HimalayasProvider;
  jobicy: JobicyProvider;
  remoteOk: RemoteOkProvider;
  workable: WorkableProvider;
  theirStack: TheirStackProvider;
  careerjet: CareerjetProvider;
  jobven: JobvenProvider;
  reed: ReedProvider;
  serpApi: SerpApiProvider;
  indeed: IndeedProvider;
  linkedIn: LinkedInProvider;
  googleJobs: GoogleJobsProvider;
  bingJobs: BingJobsProvider;
  monster: MonsterProvider;
  glassdoor: GlassdoorProvider;
  zipRecruiter: ZipRecruiterProvider;
  fantastic: FantasticJobsProvider;
  fixture: FixtureJobProvider;
}

/** The OpenWeb Ninja sources in registration order: provider, log label, switch. */
const OPENWEBNINJA_SOURCES: ReadonlyArray<
  [keyof RegistryProviders, string, string]
> = [
  ['indeed', 'Indeed', 'JOBS_INDEED_DISABLED'],
  ['linkedIn', 'LinkedIn', 'JOBS_LINKEDIN_DISABLED'],
  ['googleJobs', 'Google Jobs (OpenWeb Ninja)', 'JOBS_GOOGLEJOBS_DISABLED'],
  ['bingJobs', 'Bing Jobs', 'JOBS_BING_DISABLED'],
  ['monster', 'Monster', 'JOBS_MONSTER_DISABLED'],
  ['glassdoor', 'Glassdoor', 'JOBS_GLASSDOOR_DISABLED'],
  ['zipRecruiter', 'ZipRecruiter', 'JOBS_ZIPRECRUITER_DISABLED'],
];

/**
 * Builds the {@link ProviderRegistry} from the environment.
 *
 * Providers are registered explicitly rather than auto-discovered so the
 * fan-out order (which also decides deduplication precedence: an
 * employer's own posting first, paid and excerpt-only sources last) is
 * readable in one place:
 *
 * 1. The company feeds, each unless its switch is `true`: Greenhouse
 *    (`JOBS_GREENHOUSE_DISABLED`), Lever (`JOBS_LEVER_DISABLED`), Ashby
 *    (`JOBS_ASHBY_DISABLED`), SmartRecruiters
 *    (`JOBS_SMARTRECRUITERS_DISABLED`).
 * 2. The free job boards, each unless its switch is `true`: Himalayas
 *    (`JOBS_HIMALAYAS_DISABLED`), Jobicy (`JOBS_JOBICY_DISABLED`), RemoteOK
 *    (`JOBS_REMOTEOK_DISABLED`), Workable (`JOBS_WORKABLE_DISABLED`).
 * 3. The keyed sources:
 *    - TheirStack, when `THEIRSTACK_API_KEY` is set, unless
 *      `JOBS_THEIRSTACK_DISABLED=true`;
 *    - Careerjet, when `CAREERJET_API_KEY` is set, unless
 *      `JOBS_CAREERJET_DISABLED=true`; it also needs `CAREERJET_REFERER`
 *      (the registered site), without which it is not registered and a
 *      warning is logged;
 *    - Jobven, when `JOBVEN_API_KEY` is set, unless
 *      `JOBS_JOBVEN_DISABLED=true`;
 *    - Reed (UK searches only), when `REED_API_KEY` is set, unless
 *      `JOBS_REED_DISABLED=true`;
 *    - SerpApi (Google Jobs), when `SERPAPI_API_KEY` is set, unless
 *      `JOBS_SERPAPI_DISABLED=true`;
 *    - the OpenWeb Ninja sources, when `OPENWEBNINJA_API_KEY` is set, each
 *      unless its switch is `true`: Indeed (`JOBS_INDEED_DISABLED`),
 *      LinkedIn (`JOBS_LINKEDIN_DISABLED`), Google Jobs
 *      (`JOBS_GOOGLEJOBS_DISABLED`), Bing Jobs (`JOBS_BING_DISABLED`),
 *      Monster (`JOBS_MONSTER_DISABLED`), Glassdoor
 *      (`JOBS_GLASSDOOR_DISABLED`), ZipRecruiter
 *      (`JOBS_ZIPRECRUITER_DISABLED`). Without the key all seven are
 *      described and one line is logged.
 * 4. The dev fixture provider, only when `JOBS_FIXTURE_PROVIDER=true` and
 *    `NODE_ENV` is not `production` (in production the flag is ignored with a
 *    warning).
 *
 * Fantastic.jobs is deprecated (`deprecated/README.md`): only described,
 * never searched.
 *
 * A disabled, unconfigured or deprecated source is only described, so the
 * postings it stored keep their attribution and syndication terms. A
 * disabled source, and TheirStack, Jobven, Reed or SerpApi without its key
 * ("SerpApi not registered: SERPAPI_API_KEY is not set"), is logged once
 * at startup.
 *
 * @param env - Defaults to `process.env`; injectable for tests.
 */
export function createProviderRegistry(
  providers: RegistryProviders,
  env: NodeJS.ProcessEnv = process.env,
): ProviderRegistry {
  const logger = new LoggerService(ProviderRegistry.name);
  const registry = new ProviderRegistry();

  /**
   * Registers `provider` unless `env[flag]` is `true` or its `keyVar` (when
   * it needs a key) is not set; then it is only described, and that is
   * logged.
   */
  const add = (
    provider: JobProvider,
    label: string,
    flag: string,
    keyVar?: string,
  ): void => {
    if (env[flag] === 'true') {
      registry.describe(provider);
      logger.log(`${label} job provider disabled (${flag}=true)`);
    } else if (keyVar === undefined || env[keyVar]?.trim()) {
      registry.register(provider);
    } else {
      registry.describe(provider);
      logger.log(`${label} not registered: ${keyVar} is not set`);
    }
  };

  add(providers.greenhouse, 'Greenhouse', 'JOBS_GREENHOUSE_DISABLED');
  add(providers.lever, 'Lever', 'JOBS_LEVER_DISABLED');
  add(providers.ashby, 'Ashby', 'JOBS_ASHBY_DISABLED');
  add(
    providers.smartRecruiters,
    'SmartRecruiters',
    'JOBS_SMARTRECRUITERS_DISABLED',
  );

  add(providers.himalayas, 'Himalayas', 'JOBS_HIMALAYAS_DISABLED');
  add(providers.jobicy, 'Jobicy', 'JOBS_JOBICY_DISABLED');
  add(providers.remoteOk, 'RemoteOK', 'JOBS_REMOTEOK_DISABLED');
  add(providers.workable, 'Workable', 'JOBS_WORKABLE_DISABLED');

  add(
    providers.theirStack,
    'TheirStack',
    'JOBS_THEIRSTACK_DISABLED',
    'THEIRSTACK_API_KEY',
  );

  if (env.JOBS_CAREERJET_DISABLED === 'true') {
    registry.describe(providers.careerjet);
    logger.log(
      'Careerjet job provider disabled (JOBS_CAREERJET_DISABLED=true)',
    );
  } else if (!env.CAREERJET_API_KEY?.trim()) {
    registry.describe(providers.careerjet);
  } else if (!env.CAREERJET_REFERER?.trim()) {
    registry.describe(providers.careerjet);
    logger.warn(
      'Careerjet job provider not registered: CAREERJET_REFERER (the site registered with Careerjet, e.g. https://curri-ai.com/jobs) is not set',
    );
  } else {
    registry.register(providers.careerjet);
  }

  add(providers.jobven, 'Jobven', 'JOBS_JOBVEN_DISABLED', 'JOBVEN_API_KEY');
  add(providers.reed, 'Reed', 'JOBS_REED_DISABLED', 'REED_API_KEY');
  add(providers.serpApi, 'SerpApi', 'JOBS_SERPAPI_DISABLED', 'SERPAPI_API_KEY');

  if (env.OPENWEBNINJA_API_KEY?.trim()) {
    for (const [name, label, flag] of OPENWEBNINJA_SOURCES) {
      add(providers[name], label, flag);
    }
  } else {
    for (const [name] of OPENWEBNINJA_SOURCES) {
      registry.describe(providers[name]);
    }
    logger.log(
      `OpenWeb Ninja sources (${OPENWEBNINJA_SOURCES.map(([, label]) => label).join(', ')}) not registered: OPENWEBNINJA_API_KEY is not set`,
    );
  }

  registry.describe(providers.fantastic);

  if (env.JOBS_FIXTURE_PROVIDER === 'true') {
    if (env.NODE_ENV === 'production') {
      logger.warn(
        'JOBS_FIXTURE_PROVIDER=true is ignored in production; the fixture provider is not registered',
      );
    } else {
      registry.register(providers.fixture);
      logger.log(
        'Fixture job provider registered (JOBS_FIXTURE_PROVIDER=true)',
      );
    }
  }

  if (registry.getSources().length === 0) {
    logger.warn(
      'No job providers registered: unset the JOBS_<NAME>_DISABLED switch of a free source (Greenhouse, Lever, Ashby, SmartRecruiters, Himalayas, Jobicy, RemoteOK, Workable), set THEIRSTACK_API_KEY, JOBVEN_API_KEY, REED_API_KEY, SERPAPI_API_KEY, OPENWEBNINJA_API_KEY or CAREERJET_API_KEY with CAREERJET_REFERER, or set JOBS_FIXTURE_PROVIDER=true outside production',
    );
  }

  return registry;
}
