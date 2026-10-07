import { JobListing, SearchQuery } from '../types/job.types';

/**
 * Contract for job board provider implementations.
 * Each provider (JSearch, the dev fixture provider, ...) implements this
 * interface to normalize job search results into a unified JobListing shape.
 *
 * Providers throw {@link JobProviderError} on failure instead of returning an
 * empty result, so the search service can report outages as `degraded`.
 */
export interface JobProvider {
  /**
   * Lowercase source id, unique across registered providers (e.g. `"jsearch"`).
   * Every listing the provider returns carries this value in `source`.
   */
  readonly source: string;

  /**
   * Search for jobs using the provider's API.
   *
   * @param query - The search query with optional filters and provider config
   * @returns Normalized JobListing array (empty when nothing matched)
   * @throws JobProviderError when the call fails
   */
  search(query: SearchQuery): Promise<JobListing[]>;

  /**
   * Fetch one job by the provider's external id.
   *
   * @param externalId - The id the provider issued (`JobListing.id`)
   * @returns The listing, or `null` when the provider does not know the id
   * @throws JobProviderError when the call fails
   */
  getJob(externalId: string): Promise<JobListing | null>;
}
