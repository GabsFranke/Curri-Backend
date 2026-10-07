import type { JobMatchResult, Prisma } from '@prisma/client';
import {
  JobMatchScore,
  MATCH_WEIGHTS,
} from '../shared/matching/matching.types';
import type { JobListing } from '../types/job.types';
import { toMatchTier } from '../types/job-search.types';
import { JobListingDto } from './job-listing.dto';
import {
  JobMatchScoreDto,
  MATCH_BREAKDOWN_KEYS,
  MATCH_BREAKDOWN_LABELS,
  MatchBreakdownKey,
} from './job-match-score.dto';

/** Longest description snippet on list endpoints. */
export const DESCRIPTION_SNIPPET_LENGTH = 500;

/** Longest full description on the detail endpoint and in snapshots. */
export const FULL_DESCRIPTION_LENGTH = 12000;

/**
 * A listing as it may arrive for mapping: straight from a provider
 * (`postedDate` is a `Date`) or from a JSON snapshot (an ISO string).
 */
export type MappableJobListing = Omit<JobListing, 'postedDate'> & {
  postedDate: Date | string;
};

/** The `JobMatchResult` columns {@link matchResultRowToDto} reads. */
export type JobMatchResultRow = Pick<
  JobMatchResult,
  | 'source'
  | 'external_job_id'
  | 'overall'
  | 'score'
  | 'fit_insight'
  | 'scored_at'
>;

/** Key of `JobSearchResponse.matches` and of in-memory score maps. */
export function jobKey(source: string, jobId: string): string {
  return `${source}:${jobId}`;
}

/**
 * Whitespace-collapsed plain-text snippet of at most `maxLength` chars.
 * A cut prefers the last word boundary and ends with an ellipsis.
 */
export function toDescriptionSnippet(
  text: string,
  maxLength = DESCRIPTION_SNIPPET_LENGTH,
): string {
  const collapsed = (typeof text === 'string' ? text : '')
    .replace(/\s+/g, ' ')
    .trim();
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  const cut = collapsed.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const head = lastSpace > maxLength * 0.8 ? cut.slice(0, lastSpace) : cut;
  return `${head.trimEnd()}…`;
}

/**
 * Domain listing to wire `JobListing`.
 *
 * - `snippet: true` (list endpoints): description is a snippet of at most
 *   {@link DESCRIPTION_SNIPPET_LENGTH} chars.
 * - `snippet: false` (detail, snapshots): the full text, capped at
 *   {@link FULL_DESCRIPTION_LENGTH} chars.
 *
 * `postedDate` becomes an ISO string, `sourceIds` is dropped, and optional
 * fields are present only when set.
 */
export function toJobListingDto(
  listing: MappableJobListing,
  options: { snippet: boolean },
): JobListingDto {
  const description =
    typeof listing.description === 'string' ? listing.description : '';

  const dto: JobListingDto = {
    id: listing.id,
    source: listing.source,
    title: listing.title ?? '',
    company: listing.company ?? '',
    description: options.snippet
      ? toDescriptionSnippet(description)
      : description.slice(0, FULL_DESCRIPTION_LENGTH),
    url: listing.url ?? '',
    location: listing.location ?? '',
    postedDate: toIsoString(listing.postedDate),
  };

  if (typeof listing.isRemote === 'boolean') {
    dto.isRemote = listing.isRemote;
  }
  if (listing.employmentType) {
    dto.employmentType = listing.employmentType;
  }
  if (typeof listing.salaryMin === 'number') {
    dto.salaryMin = listing.salaryMin;
  }
  if (typeof listing.salaryMax === 'number') {
    dto.salaryMax = listing.salaryMax;
  }
  if (listing.salaryCurrency) {
    dto.salaryCurrency = listing.salaryCurrency;
  }
  if (listing.sourceTags?.length) {
    dto.sourceTags = [...listing.sourceTags];
  }

  return dto;
}

/**
 * Domain match score to wire `JobMatchScore`: scores are rounded to integers
 * in 0..100, and `tier`, the 5-item `breakdown` (weights from
 * {@link MATCH_WEIGHTS}) and `scoredAt` are added.
 */
export function toJobMatchScoreDto(
  score: JobMatchScore,
  scoredAt: Date | string,
): JobMatchScoreDto {
  const overall = toPercent(score.overall);
  const subScores: Record<MatchBreakdownKey, number> = {
    mustHaveSkills: toPercent(score.mustHaveSkills),
    niceToHaveSkills: toPercent(score.niceToHaveSkills),
    experience: toPercent(score.experience),
    domain: toPercent(score.domain),
    roleFit: toPercent(score.roleFit),
  };

  return {
    jobId: score.jobId,
    source: score.source,
    jobTitle: score.jobTitle,
    company: score.company,
    overall,
    tier: toMatchTier(overall),
    ...subScores,
    breakdown: MATCH_BREAKDOWN_KEYS.map((key) => {
      const weight = MATCH_WEIGHTS[key];
      return {
        key,
        label: MATCH_BREAKDOWN_LABELS[key],
        weight,
        maxPoints: Math.round(weight * 100),
        score: subScores[key],
        points: Math.round(subScores[key] * weight * 10) / 10,
      };
    }),
    matchedMustHaveSkills: [...score.matchedMustHaveSkills],
    missingMustHaveSkills: [...score.missingMustHaveSkills],
    matchedNiceToHaveSkills: [...score.matchedNiceToHaveSkills],
    missingNiceToHaveSkills: [...score.missingNiceToHaveSkills],
    fitInsight: score.fitInsight,
    scoredAt: toIsoString(scoredAt),
  };
}

/**
 * Stored `JobMatchResult` row to wire `JobMatchScore`.
 *
 * The identity, `overall`, `fit_insight` and `scored_at` columns are
 * authoritative; the remaining fields are read defensively from the `score`
 * JSON (a domain `JobMatchScore`), so a malformed value yields zeros and
 * empty lists rather than an exception.
 */
export function matchResultRowToDto(row: JobMatchResultRow): JobMatchScoreDto {
  const stored: Prisma.JsonObject =
    typeof row.score === 'object' &&
    row.score !== null &&
    !Array.isArray(row.score)
      ? row.score
      : {};

  return toJobMatchScoreDto(
    {
      jobId: row.external_job_id,
      source: row.source,
      jobTitle: jsonString(stored.jobTitle),
      company: jsonString(stored.company),
      overall: row.overall,
      mustHaveSkills: jsonNumber(stored.mustHaveSkills),
      niceToHaveSkills: jsonNumber(stored.niceToHaveSkills),
      experience: jsonNumber(stored.experience),
      domain: jsonNumber(stored.domain),
      roleFit: jsonNumber(stored.roleFit),
      matchedMustHaveSkills: jsonStrings(stored.matchedMustHaveSkills),
      missingMustHaveSkills: jsonStrings(stored.missingMustHaveSkills),
      matchedNiceToHaveSkills: jsonStrings(stored.matchedNiceToHaveSkills),
      missingNiceToHaveSkills: jsonStrings(stored.missingNiceToHaveSkills),
      fitInsight: row.fit_insight,
    },
    row.scored_at,
  );
}

/** Integer percentage in 0..100; non-numbers become 0. */
function toPercent(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** ISO 8601 string for a date or date string; '' when it is not a valid date. */
function toIsoString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function jsonString(value: Prisma.JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function jsonNumber(value: Prisma.JsonValue | undefined): number {
  return typeof value === 'number' ? value : 0;
}

function jsonStrings(value: Prisma.JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}
