import { JobListing, SearchQuery } from '../types/job.types';

/**
 * Contract for job board provider implementations.
 * Each provider (JSearch, Indeed, LinkedIn, etc.) implements this interface
 * to normalize job search results into a unified JobListing shape.
 */
export interface JobProvider {
  /**
   * Search for jobs using the provider's API.
   *
   * @param query - The search query with optional filters and provider config
   * @returns Normalized array of JobListing objects. Returns empty array on error.
   */
  search(query: SearchQuery): Promise<JobListing[]>;
}
