/**
 * Core types for the "Jobs For You" feature.
 *
 * These are foundational domain types shared across all job-related modules:
 * search, matching, caching, and public job boards.
 */

// ---------------------------------------------------------------------------
// Salary
// ---------------------------------------------------------------------------

/** Salary range with optional bounds and currency. */
export interface SalaryRange {
  /** Minimum salary (annual unless otherwise specified) */
  min?: number;
  /** Maximum salary (annual unless otherwise specified) */
  max?: number;
  /** ISO 4217 currency code (e.g. "USD", "EUR") */
  currency: string;
}

// ---------------------------------------------------------------------------
// JobListing
// ---------------------------------------------------------------------------

/**
 * Unified job listing shape — the canonical representation of a job posting
 * regardless of which provider it came from.
 */
export interface JobListing {
  /** Unique identifier from the source provider */
  id: string;
  /** Job title (e.g. "Senior Software Engineer") */
  title: string;
  /** Company / employer name */
  company: string;
  /** Full job description (may contain HTML or markdown depending on provider) */
  description: string;
  /** Direct URL to the original job posting */
  url: string;
  /** Location string (e.g. "San Francisco, CA", "Remote", "Hybrid — London") */
  location: string;
  /** Salary range when available from the provider */
  salaryRange?: SalaryRange;
  /** ISO-8601 date the job was posted (or scraped date as fallback) */
  postedDate: string;
  /** Source provider identifier (e.g. "linkedin", "indeed", "glassdoor") */
  source: string;
}

// ---------------------------------------------------------------------------
// JobSearchResult
// ---------------------------------------------------------------------------

/**
 * Enriched search result wrapping a JobListing with source metadata and a
 * deduplication key for cross-provider deduplication.
 */
export interface JobSearchResult {
  /** The underlying job listing */
  listing: JobListing;
  /** Source provider name (redundant with listing.source for convenience) */
  source: string;
  /**
   * Deduplication key used to merge identical jobs across providers.
   * Typically a hash of (normalized title + normalized company + location).
   */
  dedupKey: string;
  /** ISO-8601 timestamp of when this result was fetched */
  fetchedAt: string;
  /** Relevance score assigned by the provider (0-1, optional) */
  relevanceScore?: number;
}

// ---------------------------------------------------------------------------
// MatchScore
// ---------------------------------------------------------------------------

/** A single dimension in the decomposed match score. */
export interface MatchSubScore {
  /** Score for this dimension (0–100) */
  score: number;
  /** Items from the user profile that matched */
  matched: string[];
  /** Items required by the job but missing from the user profile */
  missing: string[];
  /** Weight of this dimension in the overall score (0–1) */
  weight: number;
}

/**
 * Decomposed match score between a user profile and a job listing.
 * Breaks the overall match into granular, explainable dimensions.
 */
export interface MatchScore {
  /** Overall match percentage (0–100), computed from weighted sub-scores */
  overall: number;
  /** Must-have skills match sub-score */
  mustHaveSkills: MatchSubScore;
  /** Nice-to-have skills match sub-score */
  niceToHaveSkills: MatchSubScore;
  /** Years-of-experience / seniority level match sub-score */
  experience: MatchSubScore;
  /** Domain / industry match sub-score */
  domain: MatchSubScore;
  /** Role category / job-title match sub-score */
  roleFit: MatchSubScore;
}

// ---------------------------------------------------------------------------
// CachedJobRequirements
// ---------------------------------------------------------------------------

/**
 * Structured requirements extracted from a job description.
 * Cached to avoid re-extracting via LLM on every match request.
 */
export interface CachedJobRequirements {
  /** Corresponding JobListing.id */
  jobId: string;
  /** Must-have skills listed in the job description */
  mustHaveSkills: string[];
  /** Nice-to-have / preferred skills */
  niceToHaveSkills: string[];
  /** Minimum years of experience required */
  minYearsExperience: number;
  /** Seniority level (e.g. "junior", "mid", "senior", "lead", "principal") */
  seniorityLevel: string;
  /** Domain / industry (e.g. "fintech", "healthcare", "e-commerce") */
  domain: string;
  /** Role category (e.g. "backend", "frontend", "full-stack", "devops", "data") */
  roleCategory: string;
  /** ISO-8601 timestamp of when the requirements were extracted */
  extractedAt: string;
}

// ---------------------------------------------------------------------------
// Filtering & search configuration
// ---------------------------------------------------------------------------

/** Per-provider configuration overrides for a search. */
export interface ProviderConfig {
  /** Max results to return from this specific provider */
  limit?: number;
  /** Arbitrary provider-specific overrides (API keys passed at runtime, etc.) */
  config?: Record<string, unknown>;
}

/** Optional filters applied to a job search. */
export interface JobSearchFilters {
  /** Filter by location (free-text, matched by provider) */
  location?: string;
  /** Show remote-only positions */
  remoteOnly?: boolean;
  /** Filter by seniority level */
  seniorityLevel?: string;
  /** Filter by domain / industry */
  domain?: string;
  /** Filter by role category */
  roleCategory?: string;
  /** Minimum annual salary */
  salaryMin?: number;
  /** Maximum annual salary */
  salaryMax?: number;
  /** Only include jobs posted on or after this ISO-8601 date */
  postedAfter?: string;
  /** Only include jobs posted on or before this ISO-8601 date */
  postedBefore?: string;
}

/**
 * Full search query — the primary input type for job searches.
 * Combines the keyword query, provider selection, filters, and pagination.
 */
export interface SearchQuery {
  /** Free-text search query (keywords, job title, skills, etc.) */
  query: string;
  /** Which providers to search (e.g. ["linkedin", "indeed"]) */
  providers: string[];
  /** Per-provider configuration overrides */
  providerConfig?: Record<string, ProviderConfig>;
  /** Optional filters to narrow results */
  filters?: JobSearchFilters;
}
