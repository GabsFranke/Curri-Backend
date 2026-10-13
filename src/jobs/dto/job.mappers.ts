import type {
  JobMatchRun,
  JobPosting,
  JobSearchRun,
  Prisma,
  UserJobState,
} from '@prisma/client';
import { MAX_SEARCH_LOCATIONS } from '../dashboard/draft/dto/draft.dto';
import type { JobStateDto } from '../dashboard/feed/dto/feed.dto';
import type { ProviderListingTerms } from '../interfaces/job-provider.interface';
import {
  AUTO_SCORE_OUTCOME_STATUSES,
  AUTO_SCORE_SKIP_REASONS,
  AUTO_SCORE_STOPPED_BY,
  AutoScoreOutcomeDto,
  AutoScoreRunSummaryDto,
  FREE_MATCH_OUTCOME_STATUSES,
  FREE_MATCH_UNAVAILABLE_REASONS,
  FreeMatchOutcomeDto,
  MATCH_RUN_ERROR_CODES,
  MATCH_RUN_LANES,
  MATCH_RUN_ORIGINS,
  MATCH_RUN_STATUSES,
  MatchRunDto,
  PROVIDER_FAILURE_REASONS,
  ProviderFailureDto,
  RemainingSelectionDto,
  RUN_ERROR_CODES,
  SEARCH_RUN_STATUSES,
  SearchRunDto,
  SKIPPED_POSTING_REASONS,
  SkippedPostingDto,
  TERMINAL_MATCH_RUN_STATUSES,
} from '../dashboard/runs/dto/runs.dto';
import { keepsFreeMatchClaim } from '../dashboard/runs/match-run-usage';
import type { JobMatchScore } from '../shared/matching/matching.types';
import {
  MATCH_SCORE_VERSION,
  type MatchV3Score,
  V3_WEIGHTS,
} from '../shared/matching/score-v3.util';
import { dedupeSearchQueries } from '../shared/query-dedupe.util';
import { SENIORITY_LEVELS } from '../shared/types/job-requirements.types';
import { cleanFilterTerm } from './dto-transforms';
import { isCountryCode } from '../shared/countries/countries.util';
import { REMOTE_SCOPES, SALARY_PERIODS } from '../types/job.types';
import type { JobListing } from '../types/job.types';
import {
  MatchTier,
  SENIORITIES,
  Seniority,
  toMatchTier,
} from '../types/job-search.types';
import { JobListingDto } from './job-listing.dto';
import {
  JobMatchScoreDto,
  MATCH_PART_LABELS,
  type MatchPartDto,
  type MatchPartKey,
  type MatchRequirementDto,
  type OptionalMatchPartKey,
} from './job-match-score.dto';
import {
  CURRENCY_CODE_PATTERN,
  DATE_POSTED_VALUES,
  EMPLOYMENT_TYPES,
  FILTER_FLAGS,
  FILTER_TERM_LISTS,
  JobSearchFiltersDto,
  MATCH_TIERS,
  MATCH_TIER_FILTERS,
  MAX_ELIGIBLE_COUNTRIES,
  MAX_FILTER_TERM_LENGTH,
  MAX_FILTER_TERMS,
  MAX_SALARY_FILTER,
  MAX_YEARS_EXPERIENCE_FILTER,
  SALARY_FILTER_PERIODS,
} from './job-search-filters.dto';

/** Longest description snippet on list endpoints. */
export const DESCRIPTION_SNIPPET_LENGTH = 500;

/** Longest full description on the detail endpoint and in snapshots. */
export const FULL_DESCRIPTION_LENGTH = 12000;

/**
 * A listing as it may arrive for mapping: straight from a provider
 * (`postedDate` is a `Date`) or from a JSON snapshot (an ISO string).
 */
export type MappableJobListing = Omit<
  JobListing,
  'postedDate' | 'expiresAt'
> & {
  postedDate: Date | string;
  expiresAt?: Date | string;
};

/** The `job_postings` columns {@link postingToJobListingDto} reads. */
export type PostingListingRow = Pick<
  JobPosting,
  | 'source'
  | 'external_id'
  | 'title'
  | 'company'
  | 'description'
  | 'description_complete'
  | 'url'
  | 'location'
  | 'is_remote'
  | 'employment_type'
  | 'salary_min'
  | 'salary_max'
  | 'salary_currency'
  | 'salary_min_usd'
  | 'salary_max_usd'
  | 'salary_period'
  | 'posted_at'
  | 'seniority'
  | 'min_years_experience'
  | 'country'
  | 'location_restrictions'
  | 'timezone_restrictions'
  | 'remote_scope'
  | 'expires_at'
>;

/** Options of {@link toJobListingDto} and {@link postingToJobListingDto}. */
export interface JobListingDtoOptions {
  /** true = description snippet (list endpoints), false = full text. */
  snippet: boolean;
  /**
   * The listing source's terms (`ProviderRegistry.getListingTerms`).
   * Default: no attribution, syndication allowed.
   */
  terms?: ProviderListingTerms;
}

/** The `user_job_states` match columns plus the posting identity {@link stateMatchToDto} reads. */
export type StateMatchRow = Pick<
  UserJobState,
  'match_overall' | 'match_score' | 'match_scored_at'
> & {
  posting: Pick<JobPosting, 'source' | 'external_id' | 'title' | 'company'>;
};

/** The `user_job_states` columns {@link toJobStateDto} reads. */
export type JobStateRow = Pick<
  UserJobState,
  | 'first_found_at'
  | 'last_found_at'
  | 'seen_at'
  | 'saved_at'
  | 'hidden_at'
  | 'applied_at'
  | 'tailored_cv_id'
  | 'custom_description_updated_at'
>;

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
 * fields are present only when set (`seniority` only when it is a known
 * {@link Seniority}). The reach fields are always present (`[]` and null
 * when unknown), `attribution` is `{ name, url }` when `options.terms`
 * names one (null otherwise) and `syndicationAllowed` follows the terms.
 * The USD salaries are left out: the public endpoints map listings here,
 * and the rates may not be passed on without their attribution (only
 * {@link postingToJobListingDto}, for the dashboard, sets them).
 */
export function toJobListingDto(
  listing: MappableJobListing,
  options: JobListingDtoOptions,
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
    locationRestrictions: [...(listing.locationRestrictions ?? [])],
    timezoneRestrictions: [...(listing.timezoneRestrictions ?? [])],
    remoteScope: oneOf(REMOTE_SCOPES, listing.remoteScope),
    expiresAt: listing.expiresAt
      ? toIsoString(listing.expiresAt) || null
      : null,
    attribution: options.terms?.attributionName
      ? { name: options.terms.attributionName, url: listing.url ?? '' }
      : null,
    syndicationAllowed: options.terms?.syndicationAllowed ?? true,
    descriptionComplete: listing.descriptionComplete !== false,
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
  const period = oneOf(SALARY_PERIODS, listing.salaryPeriod);
  if (period) {
    dto.salaryPeriod = period;
  }
  if (listing.sourceTags?.length) {
    dto.sourceTags = [...listing.sourceTags];
  }
  const seniority = toSeniority(listing.seniority);
  if (seniority) {
    dto.seniority = seniority;
  }
  if (typeof listing.minYearsExperience === 'number') {
    dto.minYearsExperience = listing.minYearsExperience;
  }

  return dto;
}

/**
 * Stored posting to wire `JobListing`: `id` is the provider external id (as
 * on the public board), `postedDate` is `''` when the posting has no date,
 * the description is a snippet or the full text as in
 * {@link toJobListingDto}, and `seniority`, `minYearsExperience`,
 * `salaryMinUsd`, `salaryMaxUsd` and `salaryPeriod` are always present
 * (null when the column is null).
 */
export function postingToJobListingDto(
  row: PostingListingRow,
  options: JobListingDtoOptions,
): JobListingDto {
  const dto = toJobListingDto(
    {
      id: row.external_id,
      source: row.source,
      title: row.title,
      company: row.company,
      description: row.description,
      url: row.url,
      location: row.location,
      isRemote: row.is_remote,
      employmentType: row.employment_type ?? undefined,
      salaryMin: row.salary_min ?? undefined,
      salaryMax: row.salary_max ?? undefined,
      salaryCurrency: row.salary_currency ?? undefined,
      postedDate: row.posted_at ?? '',
      locationRestrictions: row.location_restrictions,
      timezoneRestrictions: row.timezone_restrictions,
      remoteScope: oneOf(REMOTE_SCOPES, row.remote_scope) ?? undefined,
      expiresAt: row.expires_at ?? undefined,
      descriptionComplete: row.description_complete,
    },
    options,
  );
  dto.seniority = toSeniority(row.seniority);
  dto.minYearsExperience = row.min_years_experience;
  dto.salaryMinUsd = row.salary_min_usd;
  dto.salaryMaxUsd = row.salary_max_usd;
  dto.salaryPeriod = oneOf(SALARY_PERIODS, row.salary_period);
  return dto;
}

/** The posting identity a wire score carries. */
export interface ScoreIdentity {
  jobId: string;
  source: string;
  jobTitle: string;
  company: string;
}

/** Summary of a score made by the old scorer, until it is refreshed. */
export const OLD_SCORE_SUMMARY = 'Re-scoring with the new scoring...';

/** Stored part key to wire part key, in wire order. */
const PART_KEYS: Array<[keyof MatchV3Score['parts'], MatchPartKey]> = [
  ['must', 'mustHave'],
  ['nice', 'niceToHave'],
  ['experience', 'experience'],
  ['role', 'roleFit'],
];

/**
 * A score to wire `JobMatchScore`: the parts the posting states, with
 * their weights rescaled to sum to 1 (4 decimals; the last takes the
 * rounding rest) and their points (score x weight, 1 decimal, from the
 * unrounded score); the parts left out; every requirement's verdict; the
 * experience and role inputs; the summary.
 */
export function toJobMatchScoreDto(
  score: MatchV3Score,
  identity: ScoreIdentity,
  scoredAt: Date | string,
  overall: number = score.overall,
): JobMatchScoreDto {
  const stated = PART_KEYS.filter(([part]) => score.parts[part] !== null);
  const totalWeight = stated.reduce((sum, [part]) => sum + V3_WEIGHTS[part], 0);
  let weightLeft = 1;
  const parts = stated.map(([part, key], index): MatchPartDto => {
    const value = score.parts[part] ?? 0;
    const weight =
      index === stated.length - 1
        ? Math.round(weightLeft * 10_000) / 10_000
        : Math.round((V3_WEIGHTS[part] / totalWeight) * 10_000) / 10_000;
    weightLeft -= weight;
    return {
      key,
      label: MATCH_PART_LABELS[key],
      weight,
      score: toPercent(value),
      points: Math.round(value * (V3_WEIGHTS[part] / totalWeight) * 10) / 10,
    };
  });
  const notStated = PART_KEYS.filter(
    ([part, key]) => key !== 'mustHave' && score.parts[part] === null,
  ).map(([, key]) => key as OptionalMatchPartKey);
  const overallPercent = toPercent(overall);

  return {
    ...identity,
    overall: overallPercent,
    tier: toMatchTier(overallPercent),
    parts,
    notStated,
    requirements: score.requirements.map(
      (requirement): MatchRequirementDto => ({
        text: requirement.text,
        kind: requirement.kind,
        core: requirement.core,
        met: requirement.verdict === 'met',
        via:
          requirement.via === 'exact'
            ? 'name'
            : requirement.via === 'embedding'
              ? 'meaning'
              : null,
        evidence: requirement.evidence,
      }),
    ),
    experience: {
      candidateYears: Math.round(score.experience.years * 10) / 10,
      candidateLevel: score.experience.level,
      requiredYears:
        score.experience.minYears > 0 ? score.experience.minYears : null,
      requiredLevel: score.experience.jobLevel,
    },
    role: score.role.category
      ? {
          category: score.role.category,
          strength: toPercent(score.role.strength ?? 0),
          levelFit: toPercent(score.role.levelFit),
        }
      : null,
    summary: score.summary,
    basedOnSkillsOnly: score.basedOnSkillsOnly,
    scoredAt: toIsoString(scoredAt),
  };
}

/** The score as stored in `user_job_states.match_score` (version 2). */
export function toStoredScore(score: JobMatchScore): Prisma.InputJsonObject {
  const stored: MatchV3Score = {
    version: score.version,
    readingId: score.readingId,
    threshold: score.threshold,
    overall: score.overall,
    parts: score.parts,
    requirements: score.requirements,
    experience: score.experience,
    role: score.role,
    summary: score.summary,
    basedOnSkillsOnly: score.basedOnSkillsOnly,
  };
  return stored as unknown as Prisma.InputJsonObject;
}

/**
 * A stored `match_score` read as the current format (version 2), or null
 * for the old scorer's JSON and anything malformed.
 */
export function readStoredScore(
  value: Prisma.JsonValue | null,
): MatchV3Score | null {
  if (!isJsonObject(value) || value.version !== MATCH_SCORE_VERSION) {
    return null;
  }
  const { parts, experience, role } = value;
  if (
    !isJsonObject(parts) ||
    !isJsonObject(experience) ||
    !isJsonObject(role) ||
    !Array.isArray(value.requirements)
  ) {
    return null;
  }
  const requirements = value.requirements.filter(isJsonObject);
  return {
    version: MATCH_SCORE_VERSION,
    readingId: typeof value.readingId === 'string' ? value.readingId : null,
    threshold: jsonNumber(value.threshold),
    overall: jsonNumber(value.overall),
    parts: {
      must: jsonNumberOrNull(parts.must),
      nice: jsonNumberOrNull(parts.nice),
      experience: jsonNumberOrNull(parts.experience),
      role: jsonNumberOrNull(parts.role),
    },
    requirements: requirements.map((entry) => ({
      text: jsonString(entry.text),
      kind:
        entry.kind === 'nice' || entry.kind === 'other' ? entry.kind : 'must',
      core: entry.core === true,
      verdict: entry.verdict === 'met' ? 'met' : 'missing',
      via:
        entry.via === 'exact' || entry.via === 'embedding' ? entry.via : null,
      similarity: jsonNumberOrNull(entry.similarity),
      evidence: typeof entry.evidence === 'string' ? entry.evidence : null,
    })),
    experience: {
      years: jsonNumber(experience.years),
      statedYears: jsonNumberOrNull(experience.statedYears),
      datedYears: jsonNumber(experience.datedYears),
      level: oneOf(SENIORITY_LEVELS, experience.level) ?? null,
      minYears: jsonNumber(experience.minYears),
      jobLevel: oneOf(SENIORITY_LEVELS, experience.jobLevel) ?? 'mid',
    },
    role: {
      category:
        typeof role.category === 'string'
          ? (role.category as MatchV3Score['role']['category'])
          : null,
      strength: jsonNumberOrNull(role.strength),
      levelFit: jsonNumber(role.levelFit),
    },
    summary: jsonString(value.summary),
    basedOnSkillsOnly: value.basedOnSkillsOnly === true,
  };
}

/**
 * The stored match of a `user_job_states` row on the wire; `null` when the
 * posting was never scored (`match_score` or `match_scored_at` is null).
 *
 * `jobId` and `source` come from the posting, and `match_overall` is
 * authoritative for `overall`. A score of the current format maps in
 * full; a score of the old scorer (or a malformed one) maps to its overall
 * and tier only, with no parts or requirements and {@link OLD_SCORE_SUMMARY},
 * until a refresh replaces it. Never throws.
 */
export function stateMatchToDto(row: StateMatchRow): JobMatchScoreDto | null {
  if (row.match_score === null || row.match_scored_at === null) {
    return null;
  }
  const identity: ScoreIdentity = {
    jobId: row.posting.external_id,
    source: row.posting.source,
    jobTitle: row.posting.title,
    company: row.posting.company,
  };
  const stored = readStoredScore(row.match_score);
  if (stored) {
    return toJobMatchScoreDto(
      stored,
      identity,
      row.match_scored_at,
      row.match_overall ?? stored.overall,
    );
  }
  const old = isJsonObject(row.match_score) ? row.match_score : {};
  const overall = toPercent(row.match_overall ?? jsonNumber(old.overall));
  return {
    ...identity,
    overall,
    tier: toMatchTier(overall),
    parts: [],
    notStated: [],
    requirements: [],
    experience: null,
    role: null,
    summary: OLD_SCORE_SUMMARY,
    basedOnSkillsOnly: false,
    scoredAt: toIsoString(row.match_scored_at),
  };
}

/**
 * A `user_job_states` row to wire `JobState`.
 *
 * @param cvExists - whether `tailored_cv_id` still names a CV of the user;
 * when false, `tailoredCvId` is null
 */
export function toJobStateDto(
  row: JobStateRow,
  cvExists: boolean,
): JobStateDto {
  return {
    firstFoundAt: row.first_found_at.toISOString(),
    lastFoundAt: row.last_found_at.toISOString(),
    seenAt: toIsoOrNull(row.seen_at),
    savedAt: toIsoOrNull(row.saved_at),
    hiddenAt: toIsoOrNull(row.hidden_at),
    appliedAt: toIsoOrNull(row.applied_at),
    tailoredCvId: cvExists ? row.tailored_cv_id : null,
    hasCustomDescription: row.custom_description_updated_at !== null,
  };
}

/** The columns of an auto-score match run that its summary reads. */
export type AutoScoreRunRow = Pick<
  JobMatchRun,
  'status' | 'scored' | 'skipped' | 'cost_cents' | 'charged_at'
>;

/**
 * A `job_search_runs` row to wire `SearchRun`. JSON columns are read
 * defensively (malformed items are dropped), and stored `not_configured`
 * failures are left out (see `PROVIDER_FAILURE_REASONS`). A `partial` run
 * stored before they stopped counting, with no failure left, reads as
 * `completed`; a stored `failed` run stays as it is. A run that requested
 * the free match but has no stored outcome yet reports
 * `freeMatch.status: 'requested'`, and likewise `autoScore.status` for a
 * run that snapshotted auto-score on.
 *
 * @param autoScoreRun - the match run of `autoScore.matchRunId`, read now,
 *   for `autoScore.run`; null when there is none
 */
export function toSearchRunDto(
  row: JobSearchRun,
  autoScoreRun: AutoScoreRunRow | null = null,
): SearchRunDto {
  const status = oneOf(SEARCH_RUN_STATUSES, row.status) ?? 'failed';
  const failures = toProviderFailures(row.failures);
  return {
    id: row.id,
    status:
      status === 'partial' && failures.length === 0 ? 'completed' : status,
    queries: jsonStringArray(row.queries),
    filters: toSearchFiltersDto(row.filters) ?? {},
    locations: toCountryList(row.locations, MAX_SEARCH_LOCATIONS),
    refresh: row.refresh,
    providerCalls: row.provider_calls,
    postingsFound: row.postings_found,
    newPostings: row.new_postings,
    failures,
    error: oneOf(RUN_ERROR_CODES, row.error),
    freeMatch:
      toFreeMatchOutcome(row.free_match_outcome) ??
      (row.auto_free_match ? requestedFreeMatch() : null),
    autoScore: row.auto_score ? toAutoScoreOutcome(row, autoScoreRun) : null,
    createdAt: row.created_at.toISOString(),
    startedAt: toIsoOrNull(row.started_at),
    finishedAt: toIsoOrNull(row.finished_at),
  };
}

/**
 * A `job_match_runs` row to wire `MatchRun`. `charge` is null until the run
 * is terminal (`completed`, `failed` or `cancelled`); it then reports the
 * stored cost and token columns, `costCents: 0` for a free run, and whether
 * the run used the free match (the settlement's rule,
 * {@link keepsFreeMatchClaim}). `estimatedCostCents` is null for a free run.
 *
 * @param queuePosition - 1-based position among the queued runs of its
 *   lane; reported only while the run is `queued`
 */
export function toMatchRunDto(
  row: JobMatchRun,
  queuePosition: number | null = null,
): MatchRunDto {
  const status = oneOf(MATCH_RUN_STATUSES, row.status) ?? 'failed';
  const terminal = oneOf(TERMINAL_MATCH_RUN_STATUSES, status) !== null;

  return {
    id: row.id,
    status,
    origin: oneOf(MATCH_RUN_ORIGINS, row.origin) ?? 'manual',
    lane: oneOf(MATCH_RUN_LANES, row.lane) ?? 'bulk',
    queuePosition: status === 'queued' ? queuePosition : null,
    estimatedCostCents:
      row.free || row.estimated_cost_cents === null
        ? null
        : row.estimated_cost_cents.toNumber(),
    searchRunId: row.search_run_id,
    free: row.free,
    postingIds: [...row.posting_ids],
    total: row.total,
    scored: row.scored,
    skipped: toSkippedPostings(row.skipped),
    charge: terminal
      ? {
          free: row.free,
          costCents:
            row.free || row.cost_cents === null ? 0 : row.cost_cents.toNumber(),
          promptTokens: row.prompt_tokens,
          completionTokens: row.completion_tokens,
          jobsMatched: row.scored,
          cachedJobs: row.cached_jobs,
          freeMatchUsed: keepsFreeMatchClaim(row),
        }
      : null,
    error: oneOf(MATCH_RUN_ERROR_CODES, row.error),
    createdAt: row.created_at.toISOString(),
    startedAt: toIsoOrNull(row.started_at),
    finishedAt: toIsoOrNull(row.finished_at),
  };
}

/**
 * An auto-score outcome with every count 0 and nothing decided, for
 * `limitCents`; callers add the `status` and what they know.
 */
export function emptyAutoScoreOutcome(
  limitCents: number,
): Omit<AutoScoreOutcomeDto, 'status'> {
  return {
    skipReason: null,
    matchRunId: null,
    limitCents,
    candidates: 0,
    inOtherRuns: 0,
    unscorable: 0,
    queued: 0,
    leftUnscored: 0,
    stoppedBy: null,
    estimatedCostCents: 0,
    requiredCents: null,
    balanceCents: null,
    availableCents: null,
    remainingSelection: null,
    run: null,
  };
}

/**
 * The stored `auto_score_outcome` of a run that snapshotted auto-score on,
 * read defensively (`requested`, with the snapshot limit, until one is
 * stored), with `run` from `autoScoreRun`.
 */
function toAutoScoreOutcome(
  row: Pick<JobSearchRun, 'auto_score_outcome' | 'auto_score_limit_cents'>,
  autoScoreRun: AutoScoreRunRow | null,
): AutoScoreOutcomeDto {
  const stored: Prisma.JsonObject = isJsonObject(row.auto_score_outcome)
    ? row.auto_score_outcome
    : {};
  const status = oneOf(AUTO_SCORE_OUTCOME_STATUSES, stored.status);
  if (!status) {
    return {
      ...emptyAutoScoreOutcome(row.auto_score_limit_cents ?? 0),
      status: 'requested',
    };
  }
  return {
    status,
    skipReason: oneOf(AUTO_SCORE_SKIP_REASONS, stored.skipReason),
    matchRunId:
      typeof stored.matchRunId === 'string' ? stored.matchRunId : null,
    limitCents: jsonNumber(stored.limitCents),
    candidates: jsonNumber(stored.candidates),
    inOtherRuns: jsonNumber(stored.inOtherRuns),
    unscorable: jsonNumber(stored.unscorable),
    queued: jsonNumber(stored.queued),
    leftUnscored: jsonNumber(stored.leftUnscored),
    stoppedBy: oneOf(AUTO_SCORE_STOPPED_BY, stored.stoppedBy),
    estimatedCostCents: jsonNumber(stored.estimatedCostCents),
    requiredCents: jsonNumberOrNull(stored.requiredCents),
    balanceCents: jsonNumberOrNull(stored.balanceCents),
    availableCents: jsonNumberOrNull(stored.availableCents),
    remainingSelection: toRemainingSelection(stored.remainingSelection),
    run: autoScoreRun ? toAutoScoreRunSummary(autoScoreRun) : null,
  };
}

function toRemainingSelection(
  value: Prisma.JsonValue | undefined,
): RemainingSelectionDto | null {
  if (
    !isJsonObject(value) ||
    value.kind !== 'top' ||
    !isIntegerIn(value.n, 1, Number.MAX_SAFE_INTEGER)
  ) {
    return null;
  }
  return {
    kind: 'top',
    n: value.n,
    filters: toSearchFiltersDto(value.filters ?? {}) ?? {},
    view: 'all',
  };
}

function toAutoScoreRunSummary(run: AutoScoreRunRow): AutoScoreRunSummaryDto {
  return {
    status: oneOf(MATCH_RUN_STATUSES, run.status) ?? 'failed',
    scored: run.scored,
    skipped: toSkippedPostings(run.skipped).length,
    costCents:
      run.charged_at === null || run.cost_cents === null
        ? null
        : run.cost_cents.toNumber(),
  };
}

/**
 * Stored `JobSearchFilters` JSON (draft, run or saved search) to the wire
 * shape (filters contract section 1). `null` when the value is not an object.
 *
 * Keeps only well-typed fields: unknown keys and invalid values are dropped,
 * enum lists keep their known values once, free-text lists are normalized
 * (trimmed, whitespace collapsed, 1 to 60 chars, case-insensitive
 * duplicates dropped, at most 20), `eligibleCountries` keeps valid ISO codes
 * once (at most 10, see {@link toCountryList}) and empty lists are left out.
 * A legacy `matchTier: 'strong'` is read as `matchTiers: ['strong']`.
 */
export function toSearchFiltersDto(
  value: Prisma.JsonValue,
): JobSearchFiltersDto | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const filters: JobSearchFiltersDto = {};
  for (const flag of FILTER_FLAGS) {
    const raw = value[flag];
    if (typeof raw === 'boolean') {
      filters[flag] = raw;
    }
  }
  if (isIntegerIn(value.salaryMin, 0, MAX_SALARY_FILTER)) {
    filters.salaryMin = value.salaryMin;
  }
  if (
    typeof value.salaryCurrency === 'string' &&
    CURRENCY_CODE_PATTERN.test(value.salaryCurrency)
  ) {
    filters.salaryCurrency = value.salaryCurrency;
  }
  const salaryPeriod = oneOf(SALARY_FILTER_PERIODS, value.salaryPeriod);
  if (salaryPeriod) {
    filters.salaryPeriod = salaryPeriod;
  }
  if (isIntegerIn(value.maxYearsExperience, 0, MAX_YEARS_EXPERIENCE_FILTER)) {
    filters.maxYearsExperience = value.maxYearsExperience;
  }
  const datePosted = oneOf(DATE_POSTED_VALUES, value.datePosted);
  if (datePosted) {
    filters.datePosted = datePosted;
  }

  const employmentTypes = knownValues(EMPLOYMENT_TYPES, value.employmentTypes);
  if (employmentTypes.length > 0) {
    filters.employmentTypes = employmentTypes;
  }
  const seniorities = knownValues(SENIORITIES, value.seniorities);
  if (seniorities.length > 0) {
    filters.seniorities = seniorities;
  }
  const legacyTier = oneOf<MatchTier>(MATCH_TIERS, value.matchTier);
  const matchTiers = knownValues(MATCH_TIER_FILTERS, value.matchTiers);
  if (matchTiers.length > 0) {
    filters.matchTiers = matchTiers;
  } else if (legacyTier) {
    filters.matchTiers = [legacyTier];
  }

  for (const list of FILTER_TERM_LISTS) {
    const terms = normalizeFilterTerms(jsonStringArray(value[list]));
    if (terms.length > 0) {
      filters[list] = terms;
    }
  }
  const sources = [...new Set(jsonStringArray(value.sources))];
  if (sources.length > 0) {
    filters.sources = sources;
  }
  const eligibleCountries = toCountryList(
    value.eligibleCountries,
    MAX_ELIGIBLE_COUNTRIES,
  );
  if (eligibleCountries.length > 0) {
    filters.eligibleCountries = eligibleCountries;
  }
  return filters;
}

/**
 * Stored ISO country codes (draft, saved search or run Locations, the
 * `eligibleCountries` filter): string items trimmed and uppercased, invalid
 * codes dropped, each once, at most `max`. `[]` when not an array.
 */
export function toCountryList(
  value: Prisma.JsonValue | undefined,
  max: number,
): string[] {
  const codes = jsonStringArray(value)
    .map((code) => code.trim().toUpperCase())
    .filter(isCountryCode);
  return [...new Set(codes)].slice(0, max);
}

/**
 * Free-text filter terms as stored: cleaned ({@link cleanFilterTerm}),
 * blank and over-long terms dropped, case-insensitive duplicates removed
 * (first spelling kept), at most {@link MAX_FILTER_TERMS}.
 */
export function normalizeFilterTerms(terms: string[]): string[] {
  return dedupeSearchQueries(terms.map(cleanFilterTerm))
    .filter((term) => term.length <= MAX_FILTER_TERM_LENGTH)
    .slice(0, MAX_FILTER_TERMS);
}

/** The string items of a stored JSON array; `[]` when it is not an array. */
export function jsonStringArray(value: Prisma.JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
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

function toIsoOrNull(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function isJsonObject(
  value: Prisma.JsonValue | undefined,
): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A stored seniority when it is a known {@link Seniority}, else null. */
function toSeniority(value: unknown): Seniority | null {
  return oneOf(SENIORITIES, value);
}

/** The items of `value` that are one of `allowed`, each once. */
function knownValues<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T[] {
  return Array.isArray(value)
    ? [...new Set(value)].filter((item): item is T =>
        (allowed as readonly unknown[]).includes(item),
      )
    : [];
}

function isIntegerIn(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

/** `value` when it is one of `allowed`, else null. */
function oneOf<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T | null {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : null;
}

function jsonString(value: Prisma.JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function jsonNumber(value: Prisma.JsonValue | undefined): number {
  return typeof value === 'number' ? value : 0;
}

function jsonNumberOrNull(value: Prisma.JsonValue | undefined): number | null {
  return typeof value === 'number' ? value : null;
}

function toProviderFailures(value: Prisma.JsonValue): ProviderFailureDto[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const failures: ProviderFailureDto[] = [];
  for (const item of value) {
    const reason = isJsonObject(item)
      ? oneOf(PROVIDER_FAILURE_REASONS, item.reason)
      : null;
    if (
      isJsonObject(item) &&
      reason &&
      typeof item.provider === 'string' &&
      typeof item.query === 'string'
    ) {
      failures.push({ provider: item.provider, query: item.query, reason });
    }
  }
  return failures;
}

function toSkippedPostings(value: Prisma.JsonValue): SkippedPostingDto[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const skipped: SkippedPostingDto[] = [];
  for (const item of value) {
    const reason = isJsonObject(item)
      ? oneOf(SKIPPED_POSTING_REASONS, item.reason)
      : null;
    if (isJsonObject(item) && reason && typeof item.postingId === 'string') {
      skipped.push({ postingId: item.postingId, reason });
    }
  }
  return skipped;
}

function toFreeMatchOutcome(
  value: Prisma.JsonValue,
): FreeMatchOutcomeDto | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const status = oneOf(FREE_MATCH_OUTCOME_STATUSES, value.status);
  if (!status) {
    return null;
  }
  return {
    status,
    matchRunId: typeof value.matchRunId === 'string' ? value.matchRunId : null,
    postingIds: jsonStringArray(value.postingIds),
    reason: oneOf(FREE_MATCH_UNAVAILABLE_REASONS, value.reason),
  };
}

function requestedFreeMatch(): FreeMatchOutcomeDto {
  return {
    status: 'requested',
    matchRunId: null,
    postingIds: [],
    reason: null,
  };
}
