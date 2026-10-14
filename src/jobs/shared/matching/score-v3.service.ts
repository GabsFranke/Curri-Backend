import { Injectable } from '@nestjs/common';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { ProfileReadingService } from '../profile-reading/profile-reading.service';
import { PhraseEmbeddingService } from './phrase-embedding.service';
import { describeCandidateRole } from './role-fit.util';
import {
  type MatchV3Score,
  type V3Candidate,
  type V3Requirements,
  scoreJobV3,
  v3QueryPhrases,
} from './score-v3.util';
import { SkillMatcherService } from './skill-matcher.service';
import type { UserMatchProfile } from './matching.types';

/** The reading part of a {@link V3Candidate}, loaded once per batch. */
export type V3Reading = Pick<
  V3Candidate,
  'readingId' | 'basedOnSkillsOnly' | 'reading' | 'items'
> & {
  /**
   * The fingerprint of the profile the reading read; null for a fallback
   * reading, which reads the profile as it is now.
   */
  fingerprint: string | null;
};

/** {@link ScoreV3Service.readingFor}'s answer. */
export interface BatchReading {
  /** The reading (fresh or stale); null when the user has none. */
  reading: V3Reading | null;
  /** Tokens of a reading call this batch made while it waited. */
  usage: TokenUsage | null;
}

/**
 * How long {@link ScoreV3Service.readingFor} may wait for a fresh reading:
 * until `deadline` (epoch ms), or until `signal` aborts. Match runs only.
 */
export interface V3ReadingWait {
  deadline: number;
  signal?: AbortSignal;
  /**
   * Default true. False: only wait for a reading another lane or instance
   * is making; never ask for one (no call, nothing billed).
   */
  claim?: boolean;
}

/** Evidence of a fallback reading's skills. */
export const FALLBACK_SKILL_EVIDENCE = 'Listed in your Skills section';

/**
 * Scores jobs: loads the user's profile reading once per batch (waiting for
 * a fresh one in a match run), or builds a fallback reading from the SKILLS
 * section, and scores each job with {@link scoreJobV3}, embedding the
 * phrases it needs through the phrase cache. Makes no LLM call itself; the
 * reading's call is made by `ProfileReadingService`.
 */
@Injectable()
export class ScoreV3Service {
  constructor(
    private readonly readings: ProfileReadingService,
    private readonly phrases: PhraseEmbeddingService,
    private readonly matcher: SkillMatcherService,
  ) {}

  /**
   * The user's current reading (possibly stale) with its items, read
   * together, or null. With `wait`, a missing or stale reading is waited
   * for (`ProfileReadingService.awaitFreshWithItems`), which may make a
   * reading call; without it, the stored reading only: nothing is started
   * (a run whose agreed cost has no room for a reading). A reading that
   * lists skills but comes without any skill item counts as none: scoring
   * it would mark every requirement missing.
   */
  async readingFor(
    userId: string,
    wait?: V3ReadingWait,
  ): Promise<BatchReading> {
    // Only skill items: industry and narrative items are matched by other
    // requirements, which come with the posting reading v2.
    let usage: TokenUsage | null = null;
    let current;
    if (wait) {
      const waited = await this.readings.awaitFreshWithItems(
        userId,
        ['skill'],
        wait.deadline,
        wait.signal,
        { claim: wait.claim ?? true },
      );
      current = waited.reading;
      usage = waited.usage;
    } else {
      current = await this.readings.loadWithItems(userId, ['skill']);
    }
    if (
      !current ||
      (current.reading.skills.length > 0 && current.items.length === 0)
    ) {
      return { reading: null, usage };
    }
    return {
      reading: {
        readingId: current.id,
        fingerprint: current.fingerprint,
        basedOnSkillsOnly: false,
        reading: current.reading,
        items: current.items,
      },
      usage,
    };
  }

  /**
   * A reading built in code when no profile reading is available: one
   * skill per SKILLS name (with {@link FALLBACK_SKILL_EVIDENCE}), embedded
   * through the phrase cache as `search_document`; role strengths from
   * `describeCandidateRole`; seniority as inferred there; no stated years.
   * When the embeddings fail, the skills still match by name, but only by
   * name: with embeddings down, the fallback helps only the jobs whose
   * requirements name a listed skill (or its synonym), none by meaning.
   */
  async fallbackReading(profile: UserMatchProfile): Promise<V3Reading> {
    const candidate = describeCandidateRole(profile);
    const names = profile.skills;
    let embeddings: number[][] = [];
    try {
      embeddings = names.length
        ? await this.phrases.embed(names, 'search_document')
        : [];
    } catch {
      embeddings = [];
    }
    return {
      readingId: null,
      fingerprint: null,
      basedOnSkillsOnly: true,
      reading: {
        skills: names.map((name) => ({
          name,
          aliases: [],
          evidence: FALLBACK_SKILL_EVIDENCE,
        })),
        roleStrengths: Object.fromEntries(candidate.categories),
        seniority: candidate.level,
        statedYears: null,
      },
      items: embeddings.map((embedding, index) => ({
        kind: 'skill',
        text: names[index],
        evidence: FALLBACK_SKILL_EVIDENCE,
        embedding,
      })),
    };
  }

  /** Score one job's requirements against the reading and the profile. */
  async score(
    reading: V3Reading,
    profile: Pick<UserMatchProfile, 'skills' | 'yearsOfExperience'>,
    requirements: V3Requirements,
  ): Promise<MatchV3Score> {
    const candidate: V3Candidate = {
      readingId: reading.readingId,
      basedOnSkillsOnly: reading.basedOnSkillsOnly,
      reading: reading.reading,
      items: reading.items,
      profileSkills: profile.skills,
      datedYears: profile.yearsOfExperience,
    };
    const phrases = v3QueryPhrases(candidate, requirements, this.matcher);
    const vectors = phrases.length
      ? await this.phrases.embed(phrases, 'search_query')
      : [];
    return scoreJobV3(
      candidate,
      requirements,
      new Map(phrases.map((phrase, index) => [phrase, vectors[index]])),
      this.matcher,
    );
  }
}
