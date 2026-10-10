/**
 * Who may apply to a remote posting:
 * - `worldwide`: no restriction listed;
 * - `restricted`: only candidates in the listed countries;
 * - `unknown`: the provider gives no data (legacy JSearch rows).
 *
 * On-site postings have none (`null` in `job_postings.remote_scope`).
 */
export const REMOTE_SCOPES = ['worldwide', 'restricted', 'unknown'] as const;
export type RemoteScope = (typeof REMOTE_SCOPES)[number];

/**
 * The period a salary was posted per. Stored amounts are always annual;
 * this keeps how the posting stated them ("PLN 120 per hour").
 */
export const SALARY_PERIODS = ['hour', 'day', 'week', 'month', 'year'] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

/**
 * Unified job listing shape returned by all job board providers.
 * Normalized from provider-specific API responses.
 */
export interface JobListing {
  /** Unique identifier from the source provider */
  id: string;
  /** Job title (e.g., "Senior Frontend Developer") */
  title: string;
  /** Company name */
  company: string;
  /**
   * Plain-text job description. Providers return the full text (capped at
   * 12000 chars); list endpoints shorten it to a snippet when mapping.
   */
  description: string;
  /** URL to the full job posting */
  url: string;
  /** Location string (e.g., "San Francisco, CA" or "Remote") */
  location: string;
  /** Provider-reported remote flag, when the provider exposes one */
  isRemote?: boolean;
  /** Provider employment type, e.g. "FULLTIME", "PARTTIME", "CONTRACTOR" */
  employmentType?: string;
  /** Minimum salary, annualized (if available) */
  salaryMin?: number;
  /** Maximum salary, annualized (if available) */
  salaryMax?: number;
  /** Salary currency code (e.g., "USD", "EUR") */
  salaryCurrency?: string;
  /** `salaryMin` in annual USD (daily exchange rates); stored postings only */
  salaryMinUsd?: number;
  /** `salaryMax` in annual USD, as `salaryMinUsd` */
  salaryMaxUsd?: number;
  /**
   * The period the salary was posted per (`salaryMin`/`salaryMax` are
   * annualized all the same); absent means per year
   */
  salaryPeriod?: SalaryPeriod;
  /** Date the job was posted */
  postedDate: Date;
  /** Source provider identifier (e.g., "jsearch", "indeed") */
  source: string;
  /**
   * All source provider tags when listing is merged from multiple providers.
   * Set by the deduplication service when listings from different sources
   * are identified as the same job.
   */
  sourceTags?: string[];
  /**
   * Each contributing source's own external job id, keyed by lowercased source.
   *
   * Deduplication keeps one listing and discards the duplicates, so `id` only
   * ever holds the *surviving* provider's id. Anything that has to recognise
   * this job under another provider's identity (notably hidden-job exclusion,
   * which is keyed `(source, external_job_id)`, and the listing cache) needs
   * the ids that were dropped. Set by the deduplication service for every
   * listing it returns.
   */
  sourceIds?: Record<string, string>;
  /**
   * Seniority (`job_postings.seniority`). From a provider: its own level,
   * mapped to a `Seniority`, which wins over the title classifier at
   * upsert. From a stored posting: the stored value, when classified.
   */
  seniority?: string;
  /**
   * Minimum years of experience the posting asks for
   * (`job_postings.min_years_experience`). From a provider: its own figure,
   * which wins over the text extractor at upsert. From a stored posting:
   * the stored value, when it states one.
   */
  minYearsExperience?: number;
  /** ISO 3166-1 alpha-2 code of an on-site posting's country. */
  country?: string;
  /**
   * ISO codes of the countries a remote posting is restricted to; empty or
   * absent when none are listed.
   */
  locationRestrictions?: string[];
  /** UTC offsets in hours a remote posting is restricted to. */
  timezoneRestrictions?: number[];
  /**
   * Who may apply to a remote posting. Absent from a provider without the
   * data; stored as `unknown` for a remote posting then.
   */
  remoteScope?: RemoteScope;
  /** When the provider expires the posting; past = "may be closed". */
  expiresAt?: Date;
  /**
   * false when `description` is only the excerpt the provider gives
   * (Careerjet): matching still scores it, flagged as limited. Absent or
   * true: the full description.
   */
  descriptionComplete?: boolean;
}

/**
 * Enriched job listing with source metadata and deduplication key.
 * Used for cross-provider result aggregation.
 */
export interface JobSearchResult {
  /** The normalized job listing */
  listing: JobListing;
  /** Source provider identifier */
  source: string;
  /** Deduplication key (e.g., normalized URL or title+company hash) */
  dedupKey: string;
  /** Optional relevance score from the provider (0-1) */
  relevanceScore?: number;
}

/**
 * Decomposed match score for a job against a candidate profile.
 * Sub-scores and overall percentage (0-100).
 */
export interface MatchScore {
  /** Score for matched required skills (0-100) */
  mustHaveSkills: number;
  /** Score for matched nice-to-have skills (0-100) */
  niceToHaveSkills: number;
  /** Score for years of experience match (0-100) */
  experience: number;
  /** Score for domain/industry match (0-100) */
  domain: number;
  /** Score for role fit (0-100) */
  roleFit: number;
  /** Weighted overall match percentage (0-100) */
  overall: number;
}

/**
 * Filters for narrowing job search results.
 */
export interface JobSearchFilters {
  /** Geographic location filter */
  location?: string;
  /**
   * ISO 3166-1 alpha-2 code (uppercase) of the country the candidate can
   * work from. A search runs once per draft Location with it set.
   */
  country?: string;
  /** Filter for remote-only positions */
  remote?: boolean;
  /** Filter by posting date range */
  datePosted?: 'any' | 'today' | '3days' | 'week' | 'month';
  /** Filter by employment type (e.g., "FULLTIME", "CONTRACTOR") */
  employmentType?: string[];
  /** Minimum salary filter (annual, in USD) */
  salary?: number;
}

/**
 * Search query with optional provider configuration and filters.
 */
export interface SearchQuery {
  /** The search query string (e.g., "frontend developer") */
  query: string;
  /** Provider-specific configuration overrides */
  providerConfig?: Record<string, unknown>;
  /** Optional filters to narrow results */
  filters?: JobSearchFilters;
}
