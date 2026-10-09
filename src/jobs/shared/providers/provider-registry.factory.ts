import { LoggerService } from '../../../logger/logger.service';
import { FixtureJobProvider } from './fixture.provider';
import { HimalayasProvider } from './himalayas.provider';
import { ProviderRegistry } from './provider-registry';

/**
 * Builds the {@link ProviderRegistry} from the environment.
 *
 * Providers are registered explicitly rather than auto-discovered so the
 * fan-out order (which also decides deduplication precedence) is readable in
 * one place:
 *
 * 1. Himalayas, unless `JOBS_HIMALAYAS_DISABLED=true`. Disabled, it is only
 *    described, so the postings it stored keep their attribution.
 * 2. The dev fixture provider, only when `JOBS_FIXTURE_PROVIDER=true` and
 *    `NODE_ENV` is not `production` (in production the flag is ignored with a
 *    warning).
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
      'No job providers registered: unset JOBS_HIMALAYAS_DISABLED, or set JOBS_FIXTURE_PROVIDER=true outside production',
    );
  }

  return registry;
}
