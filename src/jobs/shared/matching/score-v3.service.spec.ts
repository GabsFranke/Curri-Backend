import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import type { ProfileReadingService } from '../profile-reading/profile-reading.service';
import type { UserMatchProfile } from './matching.types';
import type { PhraseEmbeddingService } from './phrase-embedding.service';
import { describeCandidateRole } from './role-fit.util';
import {
  FALLBACK_SKILL_EVIDENCE,
  ScoreV3Service,
  type V3Reading,
} from './score-v3.service';
import { SkillMatcherService } from './skill-matcher.service';

const READING: V3Reading = {
  readingId: 'reading-1',
  fingerprint: 'fingerprint-1',
  basedOnSkillsOnly: false,
  reading: {
    skills: [{ name: 'TypeScript', aliases: [], evidence: 'Built APIs.' }],
    roleStrengths: { backend: 80 },
    seniority: 'mid',
    statedYears: null,
  },
  items: [
    {
      kind: 'skill',
      text: 'TypeScript: Built APIs.',
      evidence: 'Built APIs.',
      embedding: [1, 0],
    },
  ],
};

/** `READING` as `ProfileReadingService` returns it. */
const STORED = {
  id: 'reading-1',
  fingerprint: 'fingerprint-1',
  reading: READING.reading,
  items: READING.items,
};

const REQUIREMENTS = {
  mustHaveSkills: ['TypeScript', 'Node.js or Deno'],
  niceToHaveSkills: [],
  minYearsExperience: 0,
  seniorityLevel: 'mid' as const,
  roleCategory: 'backend',
};

const READING_USAGE: TokenUsage = {
  promptTokens: 3_300,
  completionTokens: 3_500,
  model: 'quality-model',
};

const PROFILE: UserMatchProfile = {
  skills: ['TypeScript', 'PostgreSQL'],
  yearsOfExperience: 6,
  currentRoleTitle: 'Senior Backend Engineer',
  roleTitles: ['Senior Backend Engineer'],
  employers: ['Acme'],
  domainKeywords: [],
};

describe('ScoreV3Service', () => {
  let readings: { loadWithItems: jest.Mock; awaitFreshWithItems: jest.Mock };
  let phrases: { embed: jest.Mock };
  let service: ScoreV3Service;

  beforeEach(() => {
    readings = { loadWithItems: jest.fn(), awaitFreshWithItems: jest.fn() };
    phrases = {
      embed: jest.fn((list: string[]) =>
        Promise.resolve(list.map(() => [0.9, 0.1])),
      ),
    };
    service = new ScoreV3Service(
      readings as unknown as ProfileReadingService,
      phrases as unknown as PhraseEmbeddingService,
      new SkillMatcherService(),
    );
  });

  describe('readingFor', () => {
    it('loads the stored reading (fresh or stale) with its items, starting none, without a wait', async () => {
      readings.loadWithItems.mockResolvedValue({ ...STORED, fresh: false });

      await expect(service.readingFor('auth0|u')).resolves.toEqual({
        reading: READING,
        usage: null,
      });
      // Skill items only, while there are no other requirements.
      expect(readings.loadWithItems).toHaveBeenCalledWith('auth0|u', ['skill']);
    });

    it('waits for a fresh reading when given a deadline, with the same guard, and returns its tokens', async () => {
      const signal = new AbortController().signal;
      readings.awaitFreshWithItems.mockResolvedValue({
        reading: { ...STORED, fresh: true },
        outcome: 'read',
        waitedMs: 1_000,
        usage: READING_USAGE,
      });

      await expect(
        service.readingFor('auth0|u', { deadline: 123, signal }),
      ).resolves.toEqual({ reading: READING, usage: READING_USAGE });
      expect(readings.awaitFreshWithItems).toHaveBeenCalledWith(
        'auth0|u',
        ['skill'],
        123,
        signal,
        { claim: true },
      );
      expect(readings.loadWithItems).not.toHaveBeenCalled();

      readings.awaitFreshWithItems.mockResolvedValue({
        reading: { ...STORED, fresh: true, items: [] },
        outcome: 'read',
        waitedMs: 1_000,
        usage: READING_USAGE,
      });
      await expect(
        service.readingFor('auth0|u', { deadline: 123 }),
      ).resolves.toEqual({ reading: null, usage: READING_USAGE });
    });

    it('only waits for a reading under way when asked not to claim one', async () => {
      readings.awaitFreshWithItems.mockResolvedValue({
        reading: null,
        outcome: 'timeout',
        waitedMs: 60_000,
        usage: null,
      });

      await service.readingFor('auth0|u', { deadline: 123, claim: false });

      expect(readings.awaitFreshWithItems).toHaveBeenCalledWith(
        'auth0|u',
        ['skill'],
        123,
        undefined,
        { claim: false },
      );
    });

    it('has no reading before the first one is done', async () => {
      readings.loadWithItems.mockResolvedValue(null);

      await expect(service.readingFor('auth0|u')).resolves.toEqual({
        reading: null,
        usage: null,
      });
    });

    it('treats a reading with skills but no skill items as no reading', async () => {
      readings.loadWithItems.mockResolvedValue({
        ...STORED,
        fresh: true,
        items: [],
      });

      await expect(service.readingFor('auth0|u')).resolves.toEqual({
        reading: null,
        usage: null,
      });
    });

    it('keeps a reading that lists no skills, which has no skill items to find', async () => {
      const noSkills = { ...READING.reading, skills: [] };
      readings.loadWithItems.mockResolvedValue({
        ...STORED,
        fresh: true,
        reading: noSkills,
        items: [],
      });

      await expect(service.readingFor('auth0|u')).resolves.toEqual({
        reading: {
          readingId: 'reading-1',
          fingerprint: 'fingerprint-1',
          basedOnSkillsOnly: false,
          reading: noSkills,
          items: [],
        },
        usage: null,
      });
    });
  });

  describe('fallbackReading', () => {
    it('reads each listed skill with the Skills section as its evidence, embedded as documents', async () => {
      const fallback = await service.fallbackReading(PROFILE);

      const role = describeCandidateRole(PROFILE);
      expect(fallback).toEqual({
        readingId: null,
        fingerprint: null,
        basedOnSkillsOnly: true,
        reading: {
          skills: [
            {
              name: 'TypeScript',
              aliases: [],
              evidence: FALLBACK_SKILL_EVIDENCE,
            },
            {
              name: 'PostgreSQL',
              aliases: [],
              evidence: FALLBACK_SKILL_EVIDENCE,
            },
          ],
          roleStrengths: Object.fromEntries(role.categories),
          seniority: 'senior',
          statedYears: null,
        },
        items: [
          {
            kind: 'skill',
            text: 'TypeScript',
            evidence: FALLBACK_SKILL_EVIDENCE,
            embedding: [0.9, 0.1],
          },
          {
            kind: 'skill',
            text: 'PostgreSQL',
            evidence: FALLBACK_SKILL_EVIDENCE,
            embedding: [0.9, 0.1],
          },
        ],
      });
      expect(fallback.reading.roleStrengths.backend).toBeGreaterThan(0);
      expect(phrases.embed).toHaveBeenCalledWith(
        ['TypeScript', 'PostgreSQL'],
        'search_document',
      );
    });

    it('keeps the skills for matching by name when the embeddings fail', async () => {
      phrases.embed.mockRejectedValue(new Error('Bedrock down'));

      const fallback = await service.fallbackReading(PROFILE);

      expect(fallback.reading.skills.map((skill) => skill.name)).toEqual([
        'TypeScript',
        'PostgreSQL',
      ]);
      expect(fallback.items).toEqual([]);
    });

    it('makes no embedding call for a profile without skills, and has no seniority without a title or years', async () => {
      const fallback = await service.fallbackReading({
        ...PROFILE,
        skills: [],
        yearsOfExperience: 0,
        currentRoleTitle: null,
        roleTitles: [],
      });

      expect(phrases.embed).not.toHaveBeenCalled();
      expect(fallback.reading).toEqual({
        skills: [],
        roleStrengths: {},
        seniority: null,
        statedYears: null,
      });
    });
  });

  describe('score', () => {
    it('embeds only the alternatives the exact pass leaves unmet, as queries', async () => {
      const score = await service.score(
        READING,
        { skills: ['Docker'], yearsOfExperience: 2 },
        REQUIREMENTS,
      );

      expect(phrases.embed).toHaveBeenCalledWith(
        ['Node.js', 'Deno'],
        'search_query',
      );
      expect(score.requirements.map((entry) => entry.via)).toEqual([
        'exact',
        'embedding',
      ]);
      expect(score.experience.datedYears).toBe(2);
      expect(score).toMatchObject({
        readingId: 'reading-1',
        basedOnSkillsOnly: false,
      });
    });

    it('makes no embedding call when everything is met exactly', async () => {
      await service.score(
        READING,
        { skills: ['Node.js'], yearsOfExperience: 2 },
        REQUIREMENTS,
      );

      expect(phrases.embed).not.toHaveBeenCalled();
    });

    it('scores with a fallback reading as based on skills only', async () => {
      const fallback = await service.fallbackReading({
        ...PROFILE,
        skills: ['TypeScript', 'Node.js'],
      });

      const score = await service.score(
        fallback,
        { skills: ['TypeScript', 'Node.js'], yearsOfExperience: 6 },
        REQUIREMENTS,
      );

      expect(score).toMatchObject({
        readingId: null,
        basedOnSkillsOnly: true,
        overall: 100,
      });
      expect(score.requirements[0].evidence).toBe(FALLBACK_SKILL_EVIDENCE);
    });
  });
});
