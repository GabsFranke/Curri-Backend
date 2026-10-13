import { Injectable } from '@nestjs/common';
import { ProfileReadingService } from '../profile-reading/profile-reading.service';
import { PhraseEmbeddingService } from './phrase-embedding.service';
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
export type V3Reading = Pick<V3Candidate, 'readingId' | 'reading' | 'items'>;

/**
 * Score v3 for the shadow hook: loads the user's current profile reading
 * once per batch and scores each job with {@link scoreJobV3}, embedding the
 * requirement phrases through the phrase cache. Makes no LLM call; a
 * missing reading is started in the background by
 * `ProfileReadingService.current`.
 */
@Injectable()
export class ScoreV3Service {
  constructor(
    private readonly readings: ProfileReadingService,
    private readonly phrases: PhraseEmbeddingService,
    private readonly matcher: SkillMatcherService,
  ) {}

  /** The user's current reading (possibly stale) with its items, or null. */
  async readingFor(userId: string): Promise<V3Reading | null> {
    const current = await this.readings.current(userId);
    if (!current) {
      return null;
    }
    return {
      readingId: current.id,
      reading: current.reading,
      // Only skill items: industry and narrative items are matched by other
      // requirements, which come with the posting reading v2.
      items: await this.readings.items(current.id, ['skill']),
    };
  }

  /** Score one job's requirements against the reading and the profile. */
  async score(
    reading: V3Reading,
    profile: Pick<UserMatchProfile, 'skills' | 'yearsOfExperience'>,
    requirements: V3Requirements,
  ): Promise<MatchV3Score> {
    const candidate: V3Candidate = {
      ...reading,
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
