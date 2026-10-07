import { Injectable } from '@nestjs/common';
import { SectionType } from '@prisma/client';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { LoggerService } from '../../../logger/logger.service';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
import { JobListing } from '../../types/job.types';
import { ExtractedRequirements } from '../types/job-requirements.types';
import { RequirementExtractorService } from '../extraction/requirement-extractor.service';
import { SkillMatcherService } from './skill-matcher.service';
import {
  JobMatchScore,
  UserMatchProfile,
  MATCH_WEIGHTS,
  NO_REQUIREMENT_SCORE,
} from './matching.types';
import {
  calculateYearsOfExperience,
  parseProfileDate,
  ExperiencePeriod,
} from './experience-duration.util';
import { tokenize, tokenOverlapScore } from './text-similarity.util';

/**
 * How many jobs are scored at once.
 *
 * Each job costs at most one extraction call plus one insight call, so an
 * unbounded `Promise.all` over a large result set would open dozens of
 * simultaneous LLM requests and trip provider rate limits. Four keeps a batch
 * of ~20 listings fast while staying well inside those limits.
 */
const MATCH_CONCURRENCY = 4;

/** Cap on keywords retained for domain inference, to bound prompt/CPU cost. */
const MAX_DOMAIN_KEYWORDS = 200;

const INSIGHT_SYSTEM_PROMPT = `You explain job-candidate fit to a job seeker.

Given a job and a structured match breakdown, write EXACTLY ONE sentence (max 30 words) explaining why this job does or does not fit the candidate.

Rules:
- Address the candidate as "you".
- Name the single most decisive factor — a strong skill overlap, or the most important missing requirement.
- Be honest about weak matches. Do not oversell.
- Output only the sentence. No preamble, no quotes, no bullet points.`;

@Injectable()
export class MatchingService {
  constructor(
    private readonly profileVersionService: ProfileVersionService,
    private readonly requirementExtractor: RequirementExtractorService,
    private readonly skillMatcher: SkillMatcherService,
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {
    this.logger.log('MatchingService initialized');
  }

  /**
   * Score a batch of job listings against a user's profile.
   *
   * The profile is loaded once and reused across the batch. Jobs are then
   * scored concurrently (bounded by {@link MATCH_CONCURRENCY}); each one is
   * extracted, scored deterministically, and given a one-sentence insight.
   *
   * A job whose requirements cannot be extracted is logged and **omitted**
   * from the result rather than returned with a zero score, because a zero
   * would be indistinguishable from a genuine "you match nothing here" and
   * would rank a broken listing alongside real poor matches. Callers should
   * therefore not assume `result.length === jobs.length`.
   *
   * @param userId - Auth0 user ID whose profile is scored
   * @param jobs - listings to score
   * @returns match scores sorted by `overall`, highest first
   */
  async matchJobs(
    userId: string,
    jobs: JobListing[],
  ): Promise<JobMatchScore[]> {
    if (!jobs.length) {
      this.logger.log('matchJobs called with no jobs — returning empty result');
      return [];
    }

    const profile = await this.buildUserProfile(userId);

    this.logger.log(
      `Matching ${jobs.length} job(s) for user ${userId} — ` +
        `${profile.skills.length} skills, ${profile.yearsOfExperience}y experience, ` +
        `role "${profile.currentRoleTitle ?? 'unknown'}"`,
    );

    const scores = await this.mapWithConcurrency(
      jobs,
      MATCH_CONCURRENCY,
      (job) => this.scoreJobSafely(profile, job),
    );

    const matches = scores.filter(
      (score): score is JobMatchScore => score !== null,
    );

    matches.sort((a, b) => b.overall - a.overall);

    this.logger.log(
      `Scored ${matches.length}/${jobs.length} job(s); ` +
        `top match ${matches[0]?.overall ?? 0}%`,
    );

    return matches;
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

    const yearsOfExperience = calculateYearsOfExperience(
      experiences as ExperiencePeriod[],
    );

    return {
      skills,
      yearsOfExperience,
      currentRoleTitle: this.resolveCurrentRoleTitle(items, experiences),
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
   * Flatten every SKILLS category into a single list of skill names.
   *
   * SKILLS is an array section where each item is one category
   * (`{ category_name, skill_list }`), so the individual skills live one level
   * down inside `skill_list`.
   */
  private extractSkills(items: ProfileItemVersion[]): string[] {
    const skills: string[] = [];
    const seen = new Set<string>();

    for (const item of items) {
      if (item.section_type !== SectionType.SKILLS) continue;

      const record = this.asRecord(item.data);
      const list = record?.skill_list;
      if (!Array.isArray(list)) continue;

      for (const entry of list) {
        if (typeof entry !== 'string') continue;
        const trimmed = entry.trim();
        if (!trimmed) continue;

        // De-duplicate case-insensitively; the same skill often appears in
        // more than one category and would otherwise be double-counted.
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        skills.push(trimmed);
      }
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
   * The candidate's current role title.
   *
   * Prefers the most recent employment — ranked by end date, with ongoing
   * roles winning outright and start date breaking ties. Falls back to the
   * stated `target_job_title` on ABOUT_ME, which is the only signal available
   * for a candidate with no recorded employment history.
   */
  private resolveCurrentRoleTitle(
    items: ProfileItemVersion[],
    experiences: Record<string, unknown>[],
  ): string | null {
    const now = new Date();
    let best: { title: string; end: number; start: number } | null = null;

    for (const experience of experiences) {
      const title = this.readString(experience, 'job_title');
      if (!title) continue;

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

      if (!best || end > best.end || (end === best.end && start > best.start)) {
        best = { title, end, start };
      }
    }

    if (best) return best.title;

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
   * Score one job, converting any failure into a null result.
   *
   * Isolating failures per job keeps one unparseable listing — or one
   * extraction outage — from discarding an entire page of otherwise good
   * matches.
   */
  private async scoreJobSafely(
    profile: UserMatchProfile,
    job: JobListing,
  ): Promise<JobMatchScore | null> {
    try {
      return await this.scoreJob(profile, job);
    } catch (error) {
      this.logger.error(
        `Failed to score job "${job.title}" (${job.id}): ${(error as Error).message}`,
        (error as Error).stack,
      );
      return null;
    }
  }

  /** Extract requirements, compute every sub-score, and attach an insight. */
  private async scoreJob(
    profile: UserMatchProfile,
    job: JobListing,
  ): Promise<JobMatchScore> {
    const cached = await this.requirementExtractor.extractRequirements(job);
    const requirements = cached.requirements;

    const mustHave = this.skillMatcher.matchSkills(
      profile.skills,
      requirements.mustHaveSkills,
    );
    const niceToHave = this.skillMatcher.matchSkills(
      profile.skills,
      requirements.niceToHaveSkills,
    );

    const experience = this.scoreExperience(
      profile.yearsOfExperience,
      requirements.minYearsExperience,
    );
    const domain = this.scoreDomain(
      requirements.domain,
      profile.domainKeywords,
    );
    const roleFit = this.scoreRoleFit(
      requirements.roleCategory,
      profile.currentRoleTitle,
    );

    const overall = this.combineScores({
      mustHaveSkills: mustHave.score,
      niceToHaveSkills: niceToHave.score,
      experience,
      domain,
      roleFit,
    });

    const partial: JobMatchScore = {
      jobId: job.id,
      jobTitle: job.title,
      company: job.company,
      mustHaveSkills: mustHave.score,
      niceToHaveSkills: niceToHave.score,
      experience,
      domain,
      roleFit,
      overall,
      matchedMustHaveSkills: mustHave.matched,
      missingMustHaveSkills: mustHave.missing,
      matchedNiceToHaveSkills: niceToHave.matched,
      missingNiceToHaveSkills: niceToHave.missing,
      fitInsight: '',
    };

    partial.fitInsight = await this.generateFitInsight(
      job,
      partial,
      requirements,
      profile,
    );

    return partial;
  }

  /**
   * How well the candidate's tenure meets the job's minimum.
   *
   * Meeting or exceeding the bar scores 100 — extra years beyond the minimum
   * are not rewarded, since "10 years against a 3-year minimum" is not a
   * better match than "3 years", and rewarding it would push senior
   * candidates toward junior roles. Falling short scales linearly, so a
   * near-miss still surfaces.
   */
  private scoreExperience(userYears: number, minYears: number): number {
    if (!Number.isFinite(minYears) || minYears <= 0) {
      return NO_REQUIREMENT_SCORE;
    }
    if (userYears >= minYears) return 100;
    return Math.round((userYears / minYears) * 100);
  }

  /** Overlap between the job's stated domain and the candidate's history. */
  private scoreDomain(domain: string, domainKeywords: string[]): number {
    const requiredTokens = tokenize(domain);
    if (!requiredTokens.length) return NO_REQUIREMENT_SCORE;

    return tokenOverlapScore(requiredTokens, domainKeywords);
  }

  /** Overlap between the job's role category and the candidate's title. */
  private scoreRoleFit(
    roleCategory: string,
    currentRoleTitle: string | null,
  ): number {
    const requiredTokens = tokenize(roleCategory);
    if (!requiredTokens.length) return NO_REQUIREMENT_SCORE;
    if (!currentRoleTitle) return 0;

    return tokenOverlapScore(requiredTokens, tokenize(currentRoleTitle));
  }

  /** Apply {@link MATCH_WEIGHTS} to the sub-scores. */
  private combineScores(scores: {
    mustHaveSkills: number;
    niceToHaveSkills: number;
    experience: number;
    domain: number;
    roleFit: number;
  }): number {
    const weighted =
      scores.mustHaveSkills * MATCH_WEIGHTS.mustHaveSkills +
      scores.niceToHaveSkills * MATCH_WEIGHTS.niceToHaveSkills +
      scores.experience * MATCH_WEIGHTS.experience +
      scores.domain * MATCH_WEIGHTS.domain +
      scores.roleFit * MATCH_WEIGHTS.roleFit;

    // Clamp defensively: sub-scores are already 0-100, but a future sub-score
    // with a different range must not be able to emit an out-of-band percentage.
    return Math.min(100, Math.max(0, Math.round(weighted)));
  }

  /**
   * Produce the one-sentence fit explanation via the fast model.
   *
   * The insight is presentation, not data, so an LLM failure must never sink
   * an otherwise valid match — any error falls back to a deterministic
   * sentence built from the sub-scores.
   */
  private async generateFitInsight(
    job: JobListing,
    score: JobMatchScore,
    requirements: ExtractedRequirements,
    profile: UserMatchProfile,
  ): Promise<string> {
    try {
      const model = this.llmProxyService.getChatModel('fast');

      const prompt = [
        `Job: ${job.title} at ${job.company}`,
        `Overall match: ${score.overall}%`,
        `Required skills matched: ${score.matchedMustHaveSkills.join(', ') || 'none'}`,
        `Required skills missing: ${score.missingMustHaveSkills.join(', ') || 'none'}`,
        `Candidate experience: ${profile.yearsOfExperience} years (job asks for ${requirements.minYearsExperience})`,
        `Candidate current role: ${profile.currentRoleTitle ?? 'unknown'}`,
      ].join('\n');

      const response = await model.invoke([
        new SystemMessage(INSIGHT_SYSTEM_PROMPT),
        new HumanMessage(prompt),
      ]);

      const text = this.readResponseText(response.content).trim();
      if (text) return this.toSingleSentence(text);

      this.logger.warn(
        `Empty fit insight returned for job ${job.id} — using fallback`,
      );
    } catch (error) {
      this.logger.warn(
        `Fit insight generation failed for job ${job.id}: ${(error as Error).message} — using fallback`,
      );
    }

    return this.buildFallbackInsight(score);
  }

  /**
   * Flatten a LangChain message content payload into plain text.
   *
   * Content is a string for most providers but an array of typed blocks for
   * others, so both shapes are handled.
   */
  private readResponseText(content: unknown): string {
    if (typeof content === 'string') return content;

    if (Array.isArray(content)) {
      return content
        .map((block) => {
          if (typeof block === 'string') return block;
          if (block && typeof block === 'object' && 'text' in block) {
            const text = (block as { text: unknown }).text;
            return typeof text === 'string' ? text : '';
          }
          return '';
        })
        .join('');
    }

    return '';
  }

  /**
   * Trim a model response down to a single sentence.
   *
   * The prompt asks for one sentence, but models occasionally add a second;
   * truncating here keeps the UI contract regardless.
   */
  private toSingleSentence(text: string): string {
    const collapsed = text.replace(/\s+/g, ' ').trim();
    const match = /^.*?[.!?](?=\s|$)/.exec(collapsed);
    return match ? match[0] : collapsed;
  }

  /** Deterministic insight used when the model is unavailable. */
  private buildFallbackInsight(score: JobMatchScore): string {
    const matched = score.matchedMustHaveSkills.length;
    const missing = score.missingMustHaveSkills.length;
    const total = matched + missing;

    if (total === 0) {
      return `This role is a ${score.overall}% match based on your experience and background.`;
    }

    if (missing === 0) {
      return `Strong ${score.overall}% match — you meet all ${total} of the required skills for this role.`;
    }

    return (
      `A ${score.overall}% match — you have ${matched} of ${total} required skills, ` +
      `but the role also asks for ${score.missingMustHaveSkills.slice(0, 3).join(', ')}.`
    );
  }

  /**
   * Map over items with a bounded number of in-flight operations.
   *
   * Results are written back by index, so output order always mirrors input
   * order regardless of which jobs finish first.
   */
  private async mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<R>,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;

    const runners = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        for (;;) {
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
