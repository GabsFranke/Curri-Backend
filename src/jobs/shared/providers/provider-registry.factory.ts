import { LoggerService } from '../../../logger/logger.service';
import { CareerjetProvider } from './careerjet.provider';
import { FantasticJobsProvider } from './fantastic-jobs.provider';
import { FixtureJobProvider } from './fixture.provider';
import { HimalayasProvider } from './himalayas.provider';
import { JobicyProvider } from './jobicy.provider';
import { ProviderRegistry } from './provider-registry';

/**
 * Builds the {@link ProviderRegistry} from the environment.
 *
 * Providers are registered explicitly rather than auto-discovered so the
 * fan-out order (which also decides deduplication precedence) is readable in
 * one place:
 *
 * 1. Himalayas, unless `JOBS_HIMALAYAS_DISABLED=true`.
 * 2. Jobicy, unless `JOBS_JOBICY_DISABLED=true`.
 * 3. Fantastic.jobs, built but switched off: only when
 *    `JOBS_FANTASTIC_ENABLED=true` and `FANTASTICJOBS_API_KEY` is set (a
 *    paid, metered API). Startup logs whether it is enabled.
 * 4. Careerjet, when `CAREERJET_API_KEY` is set, unless
 *    `JOBS_CAREERJET_DISABLED=true`; it also needs `CAREERJET_REFERER` (the
 *    registered site), without which it is not registered and a warning is
 *    logged.
 * 5. The dev fixture provider, only when `JOBS_FIXTURE_PROVIDER=true` and
 *    `NODE_ENV` is not `production` (in production the flag is ignored with a
 *    warning).
 *
 * A disabled job board is only described, so the postings it stored keep
 * their attribution.
 *
 * JSearch (`jsearch.provider.ts`) is kept but not wired in: it only covers
 * the US market for our users. To re-enable it, add `JSearchProvider` to the
 * `JobsSharedModule` providers and to this factory's `inject` list, take it
 * as a parameter here and register it when `JSEARCH_API_KEY` is set.
 *
 * @param env - Defaults to `process.env`; injectable for tests.
 */
export function createProviderRegistry(
  himalayasProvider: HimalayasProvider,
  jobicyProvider: JobicyProvider,
  fantasticProvider: FantasticJobsProvider,
  careerjetProvider: CareerjetProvider,
  fixtureProvider: FixtureJobProvider,
  env: NodeJS.ProcessEnv = process.env,
): ProviderRegistry {
  const logger = new LoggerService(ProviderRegistry.name);
  const registry = new ProviderRegistry();

  if (env.JOBS_HIMALAYAS_DISABLED === 'true') {
    registry.describe(himalayasProvider);
    logger.log(
      'Himalayas job provider disabled (JOBS_HIMALAYAS_DISABLED=true)',
    );
  } else {
    registry.register(himalayasProvider);
  }

  if (env.JOBS_JOBICY_DISABLED === 'true') {
    registry.describe(jobicyProvider);
    logger.log('Jobicy job provider disabled (JOBS_JOBICY_DISABLED=true)');
  } else {
    registry.register(jobicyProvider);
  }

  if (
    env.JOBS_FANTASTIC_ENABLED === 'true' &&
    !!env.FANTASTICJOBS_API_KEY?.trim()
  ) {
    registry.register(fantasticProvider);
    logger.log('Fantastic.jobs provider enabled (JOBS_FANTASTIC_ENABLED=true)');
  } else {
    registry.describe(fantasticProvider);
    logger.log(
      env.JOBS_FANTASTIC_ENABLED === 'true'
        ? 'Fantastic.jobs provider is built but disabled: JOBS_FANTASTIC_ENABLED=true needs FANTASTICJOBS_API_KEY'
        : 'Fantastic.jobs provider is built but disabled (set JOBS_FANTASTIC_ENABLED=true and FANTASTICJOBS_API_KEY to enable it)',
    );
  }

  if (env.JOBS_CAREERJET_DISABLED === 'true') {
    registry.describe(careerjetProvider);
    logger.log(
      'Careerjet job provider disabled (JOBS_CAREERJET_DISABLED=true)',
    );
  } else if (!env.CAREERJET_API_KEY?.trim()) {
    registry.describe(careerjetProvider);
  } else if (!env.CAREERJET_REFERER?.trim()) {
    registry.describe(careerjetProvider);
    logger.warn(
      'Careerjet job provider not registered: CAREERJET_REFERER (the site registered with Careerjet, e.g. https://curri-ai.com/jobs) is not set',
    );
  } else {
    registry.register(careerjetProvider);
  }

  if (env.JOBS_FIXTURE_PROVIDER === 'true') {
    if (env.NODE_ENV === 'production') {
      logger.warn(
        'JOBS_FIXTURE_PROVIDER=true is ignored in production; the fixture provider is not registered',
      );
    } else {
      registry.register(fixtureProvider);
      logger.log(
        'Fixture job provider registered (JOBS_FIXTURE_PROVIDER=true)',
      );
    }
  }

  if (registry.getSources().length === 0) {
    logger.warn(
      'No job providers registered: unset JOBS_HIMALAYAS_DISABLED or JOBS_JOBICY_DISABLED, or set JOBS_FIXTURE_PROVIDER=true outside production',
    );
  }

  return registry;
}
