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
import {
  JobMatchScore,
  MatchJobsHooks,
  MatchJobsResult,
  UserMatchProfile,
  MAX_JOBS_PER_MATCH,
} from './matching.types';
import { MatchJudgeService } from './match-judge.service';
import { buildProfileInput, profileFingerprint } from './profile-input';
import {
  calculateYearsOfExperience,
  parseProfileDate,
  ExperiencePeriod,
} from './experience-duration.util';
import { tokenize } from './text-similarity.util';

/**
 * How many jobs of one `matchJobs` batch are evaluated at once (each: its
 * posting reading, then its judge call).
 *
 * The model calls of the whole process are capped apart from this: the
 * quality-model extractions by `JOBS_EXTRACTION_MAX_INFLIGHT` (default 3;
 * four in parallel once exceeded a Bedrock account's per-minute quota for
 * that model) and the fast-model judge calls by `JOBS_JUDGE_MAX_INFLIGHT`
 * (default 6), card batches first in both. The default of 4 per run keeps
 * the judge, which every job calls, busy while cached jobs skip the
 * extraction; set `JOBS_MATCH_CONCURRENCY` (1 to 8) to change it.
 * Throttled calls are retried with backoff either way.
 */
export const DEFAULT_MATCH_CONCURRENCY = 4;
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

/** What extracting and judging one job produced. */
interface JobOutcome {
  /** Null when the job could not be scored. */
  score: JobMatchScore | null;
  /** The tokens of its extraction and judge calls, one entry each. */
  usage: TokenUsage[];
  fromCache: boolean;
}

/** The profile the judge reads ({@link MatchingService.readProfile}). */
export interface JudgeProfile {
  /** `buildProfileInput` of the ACTIVE items: the judge's profile block. */
  input: string;
  /** `profileFingerprint` of those items, stored with each score. */
  fingerprint: string;
  /** How many items it holds. */
  items: number;
}

@Injectable()
export class MatchingService {
  constructor(
    private readonly profileVersionService: ProfileVersionService,
    private readonly requirementExtractor: RequirementExtractorService,
    private readonly logger: LoggerService,
    private readonly judge: MatchJudgeService,
  ) {
    this.logger.log('MatchingService initialized');
  }

  /**
   * Score a batch of job listings against a user's profile.
   *
   * The profile is read once for the batch. Each job's requirements come
   * from the posting reading (cached, else extracted; bounded by
   * {@link matchConcurrency}), then one judge call
   * (`MatchJudgeService.judge`) reads the whole profile, the job and its
   * requirement list and returns the score.
   *
   * A job whose extraction throws or falls back to keyword extraction, or
   * whose judge reply cannot be read (after one retry) or whose judge call
   * fails, is returned in `failed` rather than with a zero score, because a
   * zero would be indistinguishable from a genuine "you match nothing here".
   * The tokens of every call that returned are reported either way.
   *
   * @param userId - Auth0 user ID whose profile is scored
   * @param jobs - listings to score, at most {@link MAX_JOBS_PER_MATCH}
   * @param hooks - progress callbacks, a cancel signal and the priority;
   *   the scores are the same without them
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
        cachedJobs: 0,
        extractedJobs: 0,
      };
    }

    const profile = await this.readProfile(userId);
    // A count only: profile text stays out of logs that carry the user id.
    this.logger.log(
      `Judging ${jobs.length} job(s) for user ${userId} against ${profile.items} profile item(s)`,
    );

    const outcomes = await this.mapWithConcurrency(
      jobs,
      matchConcurrency(),
      async (job) => {
        const outcome = await this.evaluateJob(profile, job, hooks);
        if (!hooks.onJobEvaluated) return outcome;
        try {
          await hooks.onJobEvaluated({
            job,
            score: outcome.score && { ...outcome.score },
            usage: [...outcome.usage],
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
    );

    // A cancelled match returns no result.
    hooks.signal?.throwIfAborted();

    const matches: JobMatchScore[] = [];
    const failed: JobListing[] = [];
    const usage: TokenUsage[] = [];
    let cachedJobs = 0;

    outcomes.forEach((outcome, index) => {
      usage.push(...outcome.usage);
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
      cachedJobs,
      extractedJobs: matches.length - cachedJobs,
    };
  }

  /**
   * The user's ACTIVE profile items as the judge reads them, in a stable
   * order (section, then creation, then id), and their fingerprint: what
   * a batch is judged against, read once per batch, and what the billing
   * estimate sizes the judge calls from. Makes no LLM call.
   */
  async readProfile(userId: string): Promise<JudgeProfile> {
    const items = [
      ...(await this.profileVersionService.getActiveProfile(userId)),
    ].sort(
      (a, b) =>
        a.section_type.localeCompare(b.section_type) ||
        a.created_at.getTime() - b.created_at.getTime() ||
        a.id.localeCompare(b.id),
    );
    return {
      input: buildProfileInput(items),
      fingerprint: profileFingerprint(items.map((item) => item.id)),
      items: items.length,
    };
  }

  /**
   * A derived view of the user's active profile items, for callers that
   * need it (the search query builder and the search draft). Scoring reads
   * the whole profile instead.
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
   * Evaluate one job: its requirements from the posting reading, then the
   * judge. Never throws: a failure leaves the job unscored (logged), with
   * the tokens of the calls that returned, so one bad job cannot discard a
   * page of otherwise good matches.
   */
  private async evaluateJob(
    profile: JudgeProfile,
    job: JobListing,
    hooks: MatchJobsHooks,
  ): Promise<JobOutcome> {
    const priority = hooks.priority ?? 'normal';
    let extraction: RequirementExtraction;
    try {
      extraction = await this.requirementExtractor.extractRequirementsWithUsage(
        job,
        { priority },
      );
    } catch (error) {
      this.logger.error(
        `Failed to extract requirements for job "${job.title}" (${job.id}): ${(error as Error).message}`,
        (error as Error).stack,
      );
      return { score: null, usage: [], fromCache: false };
    }

    const usage = extraction.usage ? [extraction.usage] : [];
    const { fromCache } = extraction;

    if (extraction.fallback) {
      this.logger.warn(
        `Requirements for job "${job.title}" (${job.id}) fell back to keyword extraction; not scoring it`,
      );
      return { score: null, usage, fromCache };
    }

    try {
      const judged = await this.judge.judge(
        profile.input,
        job,
        extraction.requirements.requirements,
        priority,
      );
      usage.push(...judged.usage);
      if (!judged.score) {
        return { score: null, usage, fromCache };
      }
      return {
        score: {
          ...judged.score,
          jobId: job.id,
          source: job.source,
          jobTitle: job.title,
          company: job.company,
          profileFingerprint: profile.fingerprint,
        },
        usage,
        fromCache,
      };
    } catch (error) {
      this.logger.error(
        `Failed to judge job "${job.title}" (${job.id}): ${(error as Error).message}`,
        (error as Error).stack,
      );
      return { score: null, usage, fromCache };
    }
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
