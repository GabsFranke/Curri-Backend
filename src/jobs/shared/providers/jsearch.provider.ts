import axios, { AxiosError, AxiosInstance } from 'axios';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { JobProvider } from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';

/**
 * Raw response shape from the JSearch API (RapidAPI).
 *
 * @see https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch
 */
interface JSearchApiResponse {
  status: string;
  data: JSearchJobData[];
}

interface JSearchJobData {
  job_id: string;
  job_title: string;
  employer_name: string;
  job_description: string;
  job_apply_link: string;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_is_remote?: boolean;
  job_posted_at_datetime_utc?: string;
  job_min_salary?: number;
  job_max_salary?: number;
  job_salary_currency?: string;
  employer_logo?: string;
  job_employment_type?: string;
}

/** Retry configuration */
const MAX_RETRIES = 2;
const INITIAL_RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 10000;

/**
 * JSearch job board provider.
 *
 * Integrates with the JSearch API via RapidAPI to search for job listings
 * and normalizes them into the unified JobListing shape.
 *
 * @remarks
 * Requires the following environment variables:
 * - `JSEARCH_API_KEY` — Your RapidAPI API key
 * - `JSEARCH_API_HOST` — The JSearch API host (default: jsearch.p.rapidapi.com)
 */
@Injectable()
export class JSearchProvider implements JobProvider {
  private readonly logger = new LoggerService(JSearchProvider.name);
  private readonly httpClient: AxiosInstance;
  private readonly apiKey: string;
  private readonly apiHost: string;

  constructor() {
    this.apiKey = process.env.JSEARCH_API_KEY || '';
    this.apiHost = process.env.JSEARCH_API_HOST || 'jsearch.p.rapidapi.com';

    this.httpClient = axios.create({
      baseURL: `https://${this.apiHost}`,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        'X-RapidAPI-Key': this.apiKey,
        'X-RapidAPI-Host': this.apiHost,
      },
    });
  }

  /**
   * Search for jobs via the JSearch API.
   *
   * @param query - The search query with optional filters
   * @returns Normalized JobListing array. Returns empty array on any error.
   */
  async search(query: SearchQuery): Promise<JobListing[]> {
    if (!this.apiKey) {
      this.logger.warn(
        'JSEARCH_API_KEY is not set — returning empty results',
      );
      return [];
    }

    try {
      const response = await this.fetchWithRetry(query);
      return this.transformResponse(response);
    } catch (error) {
      this.handleError(error as Error);
      return [];
    }
  }

  /**
   * Fetch from JSearch API with retry and exponential backoff.
   */
  private async fetchWithRetry(
    query: SearchQuery,
  ): Promise<JSearchApiResponse> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const params: Record<string, unknown> = {
          query: query.query,
          page: '1',
          num_pages: '1',
        };

        // Map filters to JSearch API parameters
        if (query.filters) {
          if (query.filters.location) {
            params.location = query.filters.location;
          }
          if (query.filters.remote !== undefined) {
            params.remote_jobs_only = query.filters.remote;
          }
          if (query.filters.datePosted && query.filters.datePosted !== 'any') {
            params.date_posted = query.filters.datePosted;
          }
          if (
            query.filters.employmentType &&
            query.filters.employmentType.length > 0
          ) {
            params.employment_types =
              query.filters.employmentType.join(',');
          }
        }

        const { data } = await this.httpClient.get<JSearchApiResponse>(
          '/search',
          { params },
        );

        return data;
      } catch (error) {
        lastError = error as Error;

        if (attempt < MAX_RETRIES) {
          const delay = INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt);
          this.logger.warn(
            `JSearch API request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying in ${delay}ms...`,
          );
          await this.delay(delay);
        }
      }
    }

    throw lastError;
  }

  /**
   * Transform raw JSearch API response into normalized JobListing array.
   */
  private transformResponse(response: JSearchApiResponse): JobListing[] {
    if (!response?.data || !Array.isArray(response.data)) {
      this.logger.warn(
        'JSearch API returned unexpected response structure',
      );
      return [];
    }

    return response.data.map((job) => this.normalizeJob(job));
  }

  /**
   * Normalize a single JSearch job entry into a JobListing.
   */
  private normalizeJob(job: JSearchJobData): JobListing {
    return {
      id: job.job_id || `jsearch-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      title: job.job_title?.trim() || 'Untitled Position',
      company: job.employer_name?.trim() || 'Unknown Company',
      description: this.truncateDescription(
        job.job_description || 'No description available.',
      ),
      url: job.job_apply_link || '',
      location: this.buildLocation(job),
      salaryMin: job.job_min_salary ?? undefined,
      salaryMax: job.job_max_salary ?? undefined,
      salaryCurrency: job.job_salary_currency ?? undefined,
      postedDate: job.job_posted_at_datetime_utc
        ? new Date(job.job_posted_at_datetime_utc)
        : new Date(),
      source: 'jsearch',
    };
  }

  /**
   * Build a human-readable location string from JSearch location fields.
   */
  private buildLocation(job: JSearchJobData): string {
    const parts: string[] = [];

    if (job.job_is_remote) {
      parts.push('Remote');
    }

    if (job.job_city) {
      parts.push(job.job_city);
    }

    if (job.job_state) {
      parts.push(job.job_state);
    }

    if (job.job_country && !job.job_is_remote) {
      parts.push(job.job_country);
    }

    return parts.length > 0 ? parts.join(', ') : 'Location not specified';
  }

  /**
   * Truncate job description to a reasonable snippet length.
   */
  private truncateDescription(description: string, maxLength = 500): string {
    if (description.length <= maxLength) {
      return description;
    }
    return description.substring(0, maxLength).trimEnd() + '…';
  }

  /**
   * Centralized error handling: logs warnings and checks for rate limiting.
   */
  private handleError(error: Error): void {
    if (axios.isAxiosError(error)) {
      const axiosError = error as AxiosError;
      const status = axiosError.response?.status;

      if (status === 429) {
        this.logger.warn(
          'JSearch API rate limit exceeded (HTTP 429)',
        );
        return;
      }

      this.logger.warn(
        `JSearch API error: HTTP ${status || 'unknown'} — ${axiosError.message}`,
      );
      return;
    }

    this.logger.warn(
      `JSearch API error: ${error.message}`,
    );
  }

  /**
   * Promise-based delay for retry backoff.
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
