import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { JobProvider } from '../../interfaces/job-provider.interface';

/**
 * Registry that holds all registered {@link JobProvider} implementations.
 *
 * Used by the job search orchestrator to fan out search queries across
 * all available providers and aggregate results.
 *
 * @example
 * ```typescript
 * const registry = new ProviderRegistry();
 * registry.register(new JSearchProvider());
 * registry.register(new IndeedProvider());
 * const providers = registry.getAll(); // [JSearchProvider, IndeedProvider]
 * ```
 */
@Injectable()
export class ProviderRegistry {
  private readonly logger = new LoggerService(ProviderRegistry.name);
  private readonly providers: JobProvider[] = [];

  /**
   * Registers a job provider implementation.
   *
   * Providers are stored in registration order, which determines the
   * search fan-out order and deduplication precedence (first registered
   * provider's data is kept when duplicates are merged).
   *
   * @param provider - A {@link JobProvider} implementation to register
   */
  register(provider: JobProvider): void {
    this.providers.push(provider);
    this.logger.debug(
      `Registered job provider: ${provider.constructor.name}`,
    );
  }

  /**
   * Returns all registered job providers in registration order.
   *
   * @returns Array of registered {@link JobProvider} implementations
   */
  getAll(): JobProvider[] {
    return [...this.providers];
  }
}
