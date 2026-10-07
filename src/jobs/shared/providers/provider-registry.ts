import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { JobProvider } from '../../interfaces/job-provider.interface';

/**
 * Registry that holds all registered {@link JobProvider} implementations.
 *
 * Used by the job search orchestrator to fan out search queries across
 * all available providers and aggregate results, and to route single-job
 * lookups to the provider that issued the id.
 *
 * @example
 * ```typescript
 * const registry = new ProviderRegistry();
 * registry.register(jsearchProvider);
 * registry.register(fixtureProvider);
 * registry.getSources(); // ['jsearch', 'fixture']
 * registry.get('fixture'); // fixtureProvider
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
   * @throws Error when the provider has no source id, or another provider
   *   with the same source is already registered
   */
  register(provider: JobProvider): void {
    const source = ProviderRegistry.normalize(provider.source);
    if (!source) {
      throw new Error(
        `Job provider ${provider.constructor.name} has no source id`,
      );
    }
    if (this.get(source)) {
      throw new Error(
        `A job provider for source "${source}" is already registered`,
      );
    }

    this.providers.push(provider);
    this.logger.debug(
      `Registered job provider: ${provider.constructor.name} (${source})`,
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

  /**
   * Looks up the provider registered for a source id (case-insensitive).
   *
   * @returns The provider, or `undefined` when no provider has that source
   */
  get(source: string): JobProvider | undefined {
    const wanted = ProviderRegistry.normalize(source);
    if (!wanted) {
      return undefined;
    }
    return this.providers.find(
      (provider) => ProviderRegistry.normalize(provider.source) === wanted,
    );
  }

  /** Registered source ids, lowercase, in registration order. */
  getSources(): string[] {
    return this.providers.map((provider) =>
      ProviderRegistry.normalize(provider.source),
    );
  }

  private static normalize(source: unknown): string {
    return typeof source === 'string' ? source.trim().toLowerCase() : '';
  }
}
