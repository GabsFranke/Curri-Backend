import type { SearchQuery, JobListing } from '../types/job.types.js';

/**
 * Contract that every job provider must implement.
 *
 * Providers wrap external job board APIs (LinkedIn, Indeed, Glassdoor, etc.)
 * and return results in the unified {@link JobListing} shape.
 *
 * The interface is intentionally minimal so that new providers can be added
 * by implementing a single method without coupling to infrastructure concerns
 * (rate-limiting, caching, circuit-breaking) — those are handled by the
 * orchestration layer.
 */
export interface JobProvider {
  /**
   * Execute a search against the provider and return unified listings.
   *
   * @param query - The full search query including keywords, filters, and
   *   provider-specific configuration.
   * @returns A promise resolving to an array of normalized job listings.
   */
  search(query: SearchQuery): Promise<JobListing[]>;
}
