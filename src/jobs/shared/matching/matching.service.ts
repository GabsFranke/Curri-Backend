import { Injectable } from '@nestjs/common';
import { SectionType } from '@prisma/client';
import { LoggerService } from '../../../logger/logger.service';
import { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
import { JobListing } from '../../types/job.types';
import {
  RequirementExtraction,
  RequirementExtractorService,
} from '../extraction/requirement-extractor.service';
import type { ExtractedRequirements } from '../types/job-requirements.types';
import {
  JobMatchScore,
  MatchJobsHooks,
  MatchJobsResult,
  UserMatchProfile,
  MAX_JOBS_PER_MATCH,
} from './matching.types';
import {
  calculateYearsOfExperience,
  parseProfileDate,
  ExperiencePeriod,
} from './experience-duration.util';
import { tokenize } from './text-similarity.util';
import { ScoreV3Service, type V3Reading } from './score-v3.service';

/**
 * How many jobs of one `matchJobs` batch have their requirements extracted
 * at once.
 *
 * Each uncached job costs one quality-model extraction call, so an unbounded
 * `Promise.all` over a large result set would open dozens of simultaneous LLM
 * requests and trip provider rate limits. Four in parallel already exceeded a
 * Bedrock account's per-minute quota for the quality model, so the default is
 * 2; set `JOBS_MATCH_CONCURRENCY` (1 to 8) for accounts with more headroom.
 * Throttled calls are retried with backoff either way.
 *
 * The bulk and single match lanes run batches side by side, so the calls of
 * the whole process are also capped, by `JOBS_EXTRACTION_MAX_INFLIGHT`
 * (default 3; see `extractionMaxInflight`), card batches first. A slot
 * takes about 9 s per extraction (measured), so 80 uncached jobs take about
 * 6 minutes at 2 per run and about 3 at 4. Raise both (4 per run, 6 per
 * process) only after confirming the quality model's quota.
 */
export const DEFAULT_MATCH_CONCURRENCY = 2;
const MAX_MATCH_CONCURRENCY = 8;

/** Extraction parallelism from `JOBS_MATCH_CONCURRENCY`, clamped to 1..8. */
export function matchConcurrency(
  raw: string | undefined = process.env.JOBS_MATCH_CONCURRENCY,
): number {
  const parsed = Number(raw);
  if (raw === undefined || raw.trim() === '' || !Number.isInteger(parsed)) {
    return DEFAULT_MATCH_CONCURRENCY;
  }
  return Math.min(MAX_MATCH_CONCURRENCY, Math.max(1, parsed));
}

/** Cap on keywords retained for domain inference, to bound prompt/CPU cost. */
const MAX_DOMAIN_KEYWORDS = 200;

/** The reading a batch scores with, and the tokens it cost the batch. */
interface ReadingForBatch {
  reading: V3Reading;
  usage: TokenUsage | null;
}

/** What extracting and scoring one job produced. */
interface JobOutcome {
  /** Null when the job could not be scored. */
  score: JobMatchScore | null;
  usage: TokenUsage | null;
  fromCache: boolean;
}

@Injectable()
export class MatchingService {
  constructor(
    private readonly profileVersionService: ProfileVersionService,
    private readonly requirementExtractor: RequirementExtractorService,
    private readonly logger: LoggerService,
    private readonly scoreV3: ScoreV3Service,
  ) {
    this.logger.log('MatchingService initialized');
  }

  /**
   * Score a batch of job listings against a user's profile.
   *
   * The profile is loaded once and reused across the batch, and so is the
   * profile reading the scores read: loaded while the jobs' requirements
   * are extracted (bounded by {@link matchConcurrency}), and waited for until
   * `hooks.readingDeadline` when there is no fresh one. Without any
   * reading, a fallback built from the SKILLS section is used. Each job is
   * then scored in code (`ScoreV3Service.score`, no LLM call).
   *
   * A job whose extraction throws or falls back to keyword extraction, or
   * whose scoring fails, is returned in `failed` rather than with a zero
   * score, because a zero would be indistinguishable from a genuine "you
   * match nothing here".
   *
   * @param userId - Auth0 user ID whose profile is scored
   * @param jobs - listings to score, at most {@link MAX_JOBS_PER_MATCH}
   * @param hooks - progress callbacks, a cancel signal and the wait for the
   *   reading; the scores are the same without them
   * @throws RangeError when more than {@link MAX_JOBS_PER_MATCH} jobs are given
   * @throws the reason of `hooks.signal` once it is aborted
   */
  async matchJobs(
    userId: string,
    jobs: JobListing[],
    hooks: MatchJobsHooks = {},
  ): Promise<MatchJobsResult> {
    if (jobs.length > MAX_JOBS_PER_MATCH) {
      throw new RangeError(
        `matchJobs accepts at most ${MAX_JOBS_PER_MATCH} jobs, got ${jobs.length}`,
      );
    }

    if (!jobs.length) {
      this.logger.log('matchJobs called with no jobs, returning empty result');
      return {
        matches: [],
        failed: [],
        usage: [],
        readingUsage: null,
        cachedJobs: 0,
        extractedJobs: 0,
      };
    }

    const profile = await this.buildUserProfile(userId);

    // Counts only: profile text such as the role title stays out of logs
    // that carry the user id.
    this.logger.log(
      `Matching ${jobs.length} job(s) for user ${userId}: ` +
        `${profile.skills.length} skills, ${profile.yearsOfExperience}y experience`,
    );

    // The reading is loaded, and waited for when the caller allows it,
    // while the jobs are extracted; the wait stops once every job is
    // evaluated or the match is cancelled.
    const readingStop = new AbortController();
    const stopReading = () => readingStop.abort();
    hooks.signal?.addEventListener('abort', stopReading, { once: true });
    const reading = this.loadReading(
      userId,
      profile,
      hooks.readingDeadline,
      readingStop.signal,
      !hooks.readingPollOnly,
    );

    const outcomes = await this.mapWithConcurrency(
      jobs,
      matchConcurrency(),
      async (job) => {
        const outcome = await this.evaluateJob(profile, job, reading, hooks);
        if (!hooks.onJobEvaluated) return outcome;
        try {
          await hooks.onJobEvaluated({
            job,
            score: outcome.score && { ...outcome.score },
            usage: outcome.usage,
            fromCache: outcome.fromCache,
          });
        } catch (error) {
          this.logger.error(
            `onJobEvaluated hook failed for job "${job.title}" (${job.id}): ${(error as Error).message}`,
            (error as Error).stack,
          );
        }
        return outcome;
      },
      () => hooks.signal?.aborted === true,
    ).finally(() => {
      hooks.signal?.removeEventListener('abort', stopReading);
      readingStop.abort();
    });

    // A cancelled match returns no result.
    hooks.signal?.throwIfAborted();

    const matches: JobMatchScore[] = [];
    const failed: JobListing[] = [];
    const usage: TokenUsage[] = [];
    let cachedJobs = 0;

    outcomes.forEach((outcome, index) => {
      if (outcome.usage) usage.push(outcome.usage);
      if (!outcome.score) {
        failed.push(jobs[index]);
        return;
      }
      matches.push(outcome.score);
      if (outcome.fromCache) cachedJobs++;
    });
    matches.sort((a, b) => b.overall - a.overall);

    this.logger.log(
      `Scored ${matches.length}/${jobs.length} job(s); ` +
        `top match ${matches[0]?.overall ?? 0}%`,
    );

    return {
      matches,
      failed,
      usage,
      // Settled: every scored job awaited it, and the wait has stopped.
      readingUsage: (await reading).usage,
      cachedJobs,
      extractedJobs: matches.length - cachedJobs,
    };
  }

  /**
   * Assemble the scoring profile from the user's active profile items.
   *
   * Exposed for reuse by callers that need the same derived view (for example
   * a query builder generating searches from the profile).
   */
  async buildUserProfile(userId: string): Promise<UserMatchProfile> {
    const items = await this.profileVersionService.getActiveProfile(userId);

    const skills = this.extractSkills(items);
    const experiences = this.extractExperienceItems(items);
    const ranked = this.rankByRecency(experiences);
    const roleTitles = this.distinctField(ranked, 'job_title');

    const yearsOfExperience = calculateYearsOfExperience(
      experiences as ExperiencePeriod[],
    );

    return {
      skills,
      yearsOfExperience,
      currentRoleTitle: roleTitles[0] ?? this.readTargetJobTitle(items),
      roleTitles,
      employers: this.distinctField(ranked, 'company_name'),
      domainKeywords: this.buildDomainKeywords(skills, experiences),
    };
  }

  /** Read an item's JSON payload as a plain object, or null if unusable. */
  private asRecord(data: unknown): Record<string, unknown> | null {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return null;
    }
    return data as Record<string, unknown>;
  }

  /** Read a string field from a profile item payload. */
  private readString(
    record: Record<string, unknown> | null,
    key: string,
  ): string | null {
    if (!record) return null;
    const value = record[key];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  /**
   * Collect the skill names from the SKILLS section.
   *
   * Each SKILLS profile item is one skill, `{ skill_name, category,
   * proficiency }` (see `skillSchema` in `user-profile-for-import.schema.ts`).
   * A `skill_list: string[]` payload, the categorized shape used by CV preview
   * content, is also accepted so either shape yields skills.
   */
  private extractSkills(items: ProfileItemVersion[]): string[] {
    const skills: string[] = [];
    const seen = new Set<string>();

    const add = (entry: unknown): void => {
      if (typeof entry !== 'string') return;
      const trimmed = entry.trim();
      if (!trimmed) return;

      // De-duplicate case-insensitively; the same skill often appears more
      // than once and would otherwise be double-counted.
      const key = trimmed.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      skills.push(trimmed);
    };

    for (const item of items) {
      if (item.section_type !== SectionType.SKILLS) continue;

      const record = this.asRecord(item.data);
      if (!record) continue;

      add(record.skill_name);

      const list = record.skill_list;
      if (Array.isArray(list)) list.forEach(add);
    }

    return skills;
  }

  /** All EXPERIENCE item payloads, in profile order. */
  private extractExperienceItems(
    items: ProfileItemVersion[],
  ): Record<string, unknown>[] {
    return items
      .filter((item) => item.section_type === SectionType.EXPERIENCE)
      .map((item) => this.asRecord(item.data))
      .filter((record): record is Record<string, unknown> => record !== null);
  }

  /**
   * Experiences ordered most recent first.
   *
   * Ranked by end date, with ongoing roles (no end date) counting as "now",
   * and start date breaking ties. The sort is stable, so exact ties keep their
   * profile order.
   */
  private rankByRecency(
    experiences: Record<string, unknown>[],
  ): Record<string, unknown>[] {
    const now = new Date();
    const descending = (a: number, b: number): number =>
      a === b ? 0 : a > b ? -1 : 1;

    return experiences
      .map((experience) => {
        const rawEnd =
          typeof experience.end_date === 'string' ? experience.end_date : '';
        const parsedEnd = parseProfileDate(rawEnd, now);
        // An absent end date means the role is ongoing, so it sorts as "now".
        const end = rawEnd.trim()
          ? (parsedEnd?.getTime() ?? Number.NEGATIVE_INFINITY)
          : now.getTime();
        const start =
          parseProfileDate(
            typeof experience.start_date === 'string'
              ? experience.start_date
              : null,
            now,
          )?.getTime() ?? Number.NEGATIVE_INFINITY;
        return { experience, end, start };
      })
      .sort((a, b) => descending(a.end, b.end) || descending(a.start, b.start))
      .map(({ experience }) => experience);
  }

  /** Distinct non-empty values of one string field, case-insensitively. */
  private distinctField(
    records: Record<string, unknown>[],
    key: string,
  ): string[] {
    const seen = new Set<string>();
    const values: string[] = [];

    for (const record of records) {
      const value = this.readString(record, key);
      if (!value || seen.has(value.toLowerCase())) continue;
      seen.add(value.toLowerCase());
      values.push(value);
    }

    return values;
  }

  /**
   * A `target_job_title` stated on ABOUT_ME, used as the current role title
   * for a candidate with no recorded employment history.
   */
  private readTargetJobTitle(items: ProfileItemVersion[]): string | null {
    for (const item of items) {
      if (item.section_type !== SectionType.ABOUT_ME) continue;
      const target = this.readString(
        this.asRecord(item.data),
        'target_job_title',
      );
      if (target) return target;
    }
    return null;
  }

  /**
   * Build the keyword bag used for domain matching.
   *
   * The profile schema has no industry field, so the candidate's domain is
   * inferred from the text they do have: employers, role titles, and the
   * narrative of each role. Skills are included because they often carry the
   * domain outright ("Solidity", "HIPAA", "AWS").
   */
  private buildDomainKeywords(
    skills: string[],
    experiences: Record<string, unknown>[],
  ): string[] {
    const keywords = new Set<string>();

    const absorb = (text: string | null | undefined): void => {
      // Skip tokenizing once the cap is reached; the tokens would be dropped.
      if (keywords.size >= MAX_DOMAIN_KEYWORDS) return;
      for (const token of tokenize(text)) {
        if (keywords.size >= MAX_DOMAIN_KEYWORDS) return;
        keywords.add(token);
      }
    };

    for (const experience of experiences) {
      absorb(this.readString(experience, 'company_name'));
      absorb(this.readString(experience, 'job_title'));
      absorb(this.readString(experience, 'description'));

      const highlights = experience.highlights;
      if (Array.isArray(highlights)) {
        for (const highlight of highlights) {
          if (typeof highlight === 'string') absorb(highlight);
        }
      }
    }

    for (const skill of skills) absorb(skill);

    return [...keywords];
  }

  /**
   * Extract and score one job, converting any failure into an unscored
   * outcome.
   *
   * Isolating failures per job keeps one unparseable listing, or one
   * extraction outage, from discarding an entire page of otherwise good
   * matches. Usage is kept even for a failed job, since the tokens were
   * spent, except for a job in `hooks.unbilledJobIds`.
   */
  private async evaluateJob(
    profile: UserMatchProfile,
    job: JobListing,
    reading: Promise<ReadingForBatch>,
    hooks: MatchJobsHooks,
  ): Promise<JobOutcome> {
    const billed = (usage: TokenUsage | null): TokenUsage | null =>
      hooks.unbilledJobIds?.has(job.id) ? null : usage;

    let extraction: RequirementExtraction;
    try {
      extraction = await this.requirementExtractor.extractRequirementsWithUsage(
        job,
        {
          priority: hooks.priority ?? 'normal',
          ...(hooks.cachedRequirementsOnly ? { cachedOnly: true } : {}),
        },
      );
    } catch (error) {
      this.logger.error(
        `Failed to extract requirements for job "${job.title}" (${job.id}): ${(error as Error).message}`,
        (error as Error).stack,
      );
      return { score: null, usage: null, fromCache: false };
    }

    const usage = billed(extraction.usage);
    const { fromCache } = extraction;

    if (extraction.fallback) {
      this.logger.warn(
        `Requirements for job "${job.title}" (${job.id}) fell back to keyword extraction; not scoring it`,
      );
      return { score: null, usage, fromCache };
    }

    try {
      const score = await this.scoreJob(
        profile,
        job,
        (await reading).reading,
        extraction.requirements.requirements,
      );
      return { score, usage, fromCache };
    } catch (error) {
      this.logger.error(
        `Failed to score job "${job.title}" (${job.id}): ${(error as Error).message}`,
        (error as Error).stack,
      );
      return { score: null, usage, fromCache };
    }
  }

  /** One job's score ({@link ScoreV3Service.score}) with its listing. */
  private async scoreJob(
    profile: UserMatchProfile,
    job: JobListing,
    reading: V3Reading,
    requirements: ExtractedRequirements,
  ): Promise<JobMatchScore> {
    const score = await this.scoreV3.score(reading, profile, requirements);
    return {
      ...score,
      jobId: job.id,
      source: job.source,
      jobTitle: job.title,
      company: job.company,
      readingFingerprint: reading.fingerprint,
    };
  }

  /**
   * The reading the batch scores with. With a `deadline` a missing or
   * stale reading is waited for until then, or until `signal` aborts, and
   * may be read (with `claim` false, only one under way is waited for);
   * without one the stored reading is used and no reading is
   * started (a run whose agreed cost has no room for one). Without any
   * reading, or when it cannot be loaded (logged), a fallback built from
   * the SKILLS section: a job never fails because of the reading. Never
   * rejects.
   */
  private async loadReading(
    userId: string,
    profile: UserMatchProfile,
    deadline: number | undefined,
    signal: AbortSignal,
    claim: boolean,
  ): Promise<ReadingForBatch> {
    let usage: TokenUsage | null = null;
    try {
      const found =
        deadline === undefined
          ? await this.scoreV3.readingFor(userId)
          : await this.scoreV3.readingFor(userId, { deadline, signal, claim });
      usage = found.usage;
      if (found.reading) {
        return { reading: found.reading, usage };
      }
    } catch (error) {
      this.logger.warn(
        `The profile reading of user ${userId} could not be loaded: ${(error as Error).message}`,
      );
    }
    this.logger.log(
      `Scoring user ${userId} with a fallback reading of ${profile.skills.length} listed skills`,
    );
    return { reading: await this.scoreV3.fallbackReading(profile), usage };
  }

  /**
   * Map over items with a bounded number of in-flight operations.
   *
   * Results are written back by index, so output order always mirrors input
   * order regardless of which jobs finish first. Once `shouldStop` returns
   * true no runner takes another item (items in flight finish), and the
   * indexes never taken stay empty.
   */
  private async mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<R>,
    shouldStop: () => boolean = () => false,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;

    const runners = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        for (;;) {
          if (shouldStop()) return;
          const index = cursor++;
          if (index >= items.length) return;
          results[index] = await worker(items[index]);
        }
      },
    );

    await Promise.all(runners);
    return results;
  }
}
