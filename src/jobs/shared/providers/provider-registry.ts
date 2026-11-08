import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderListingTerms,
  providerTraits,
} from '../../interfaces/job-provider.interface';

/**
 * Listing terms of a provider, with the defaults for the optional
 * {@link JobProvider} members: no attribution, no syndication (only an
 * explicit `syndicationAllowed: true` allows it, so a source the code does
 * not know fails closed). A blank attribution name counts as none.
 */
export function listingTermsOf(
  provider: JobProvider | undefined,
): ProviderListingTerms {
  const { attributionName, syndicationAllowed } = providerTraits(provider);
  return { attributionName, syndicationAllowed };
}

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
 * registry.register(himalayasProvider);
 * registry.register(fixtureProvider);
 * registry.getSources(); // ['himalayas', 'fixture']
 * registry.get('fixture'); // fixtureProvider
 * ```
 *
 * A provider can also be only described ({@link describe}): it is never
 * searched, but the postings it stored keep its listing terms
 * (attribution, syndication), for example while it is disabled.
 */
@Injectable()
export class ProviderRegistry {
  private readonly logger = new LoggerService(ProviderRegistry.name);
  private readonly providers: JobProvider[] = [];
  /** Providers known for their listing terms only, never searched. */
  private readonly described: JobProvider[] = [];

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

  /**
   * Records a provider for its listing terms only: {@link getListingTerms}
   * knows it, but it is never searched, listed or used for job lookups. A
   * registered provider of the same source takes precedence.
   */
  describe(provider: JobProvider): void {
    this.described.push(provider);
  }

  /**
   * Listing terms of a source ({@link listingTermsOf}): the registered
   * provider's, else a described provider's, else the defaults. A source
   * is syndicated only while it is registered and on the public board,
   * whatever its terms: a source Curri no longer reads (disabled, or
   * without its key) cannot keep its jobs' closings current, and its terms
   * may want the pages down once it is unused (TheirStack §4.10); a source
   * off the public board has only the jobs members' private searches
   * found. A described source keeps its attribution.
   */
  getListingTerms(source: string): ProviderListingTerms {
    const wanted = ProviderRegistry.normalize(source);
    const registered = this.get(source);
    const terms = listingTermsOf(
      registered ??
        this.described.find(
          (provider) => ProviderRegistry.normalize(provider.source) === wanted,
        ),
    );
    return registered && providerTraits(registered).publicBoard
      ? terms
      : { ...terms, syndicationAllowed: false };
  }

  private static normalize(source: unknown): string {
    return typeof source === 'string' ? source.trim().toLowerCase() : '';
  }
}
