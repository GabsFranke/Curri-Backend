import { LoggerService } from '../../../logger/logger.service';
import { FixtureJobProvider } from './fixture.provider';
import { JSearchProvider } from './jsearch.provider';
import { ProviderRegistry } from './provider-registry';

/**
 * Builds the {@link ProviderRegistry} from the environment.
 *
 * Providers are registered explicitly rather than auto-discovered so the
 * fan-out order (which also decides deduplication precedence) is readable in
 * one place:
 *
 * 1. JSearch, only when `JSEARCH_API_KEY` is set.
 * 2. The dev fixture provider, only when `JOBS_FIXTURE_PROVIDER=true` and
 *    `NODE_ENV` is not `production` (in production the flag is ignored with a
 *    warning).
 *
 * @param env - Defaults to `process.env`; injectable for tests.
 */
export function createProviderRegistry(
  jsearchProvider: JSearchProvider,
  fixtureProvider: FixtureJobProvider,
  env: NodeJS.ProcessEnv = process.env,
): ProviderRegistry {
  const logger = new LoggerService(ProviderRegistry.name);
  const registry = new ProviderRegistry();

  if (env.JSEARCH_API_KEY) {
    registry.register(jsearchProvider);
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
      'No job providers registered: set JSEARCH_API_KEY, or JOBS_FIXTURE_PROVIDER=true outside production',
    );
  }

  return registry;
}
