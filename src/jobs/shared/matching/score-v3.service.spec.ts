import type { ProfileReadingService } from '../profile-reading/profile-reading.service';
import type { PhraseEmbeddingService } from './phrase-embedding.service';
import { ScoreV3Service, type V3Reading } from './score-v3.service';
import { SkillMatcherService } from './skill-matcher.service';

const READING: V3Reading = {
  readingId: 'reading-1',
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

const REQUIREMENTS = {
  mustHaveSkills: ['TypeScript', 'Node.js or Deno'],
  niceToHaveSkills: [],
  minYearsExperience: 0,
  seniorityLevel: 'mid' as const,
  roleCategory: 'backend',
};

describe('ScoreV3Service', () => {
  let readings: { currentWithItems: jest.Mock; awaitFreshWithItems: jest.Mock };
  let phrases: { embed: jest.Mock };
  let service: ScoreV3Service;

  beforeEach(() => {
    readings = { currentWithItems: jest.fn(), awaitFreshWithItems: jest.fn() };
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

  it('loads the current reading (fresh or stale) together with its items', async () => {
    readings.currentWithItems.mockResolvedValue({
      id: 'reading-1',
      reading: READING.reading,
      fresh: false,
      items: READING.items,
    });

    await expect(service.readingFor('auth0|u')).resolves.toEqual(READING);
    // Skill items only, while there are no other requirements.
    expect(readings.currentWithItems).toHaveBeenCalledWith('auth0|u', [
      'skill',
    ]);
  });

  it('waits for a fresh reading when given a deadline, with the same guard', async () => {
    const signal = new AbortController().signal;
    readings.awaitFreshWithItems.mockResolvedValue({
      reading: {
        id: 'reading-1',
        reading: READING.reading,
        fresh: true,
        items: READING.items,
      },
      outcome: 'read',
      waitedMs: 1_000,
    });

    await expect(
      service.readingFor('auth0|u', { deadline: 123, signal }),
    ).resolves.toEqual(READING);
    expect(readings.awaitFreshWithItems).toHaveBeenCalledWith(
      'auth0|u',
      ['skill'],
      123,
      signal,
    );
    expect(readings.currentWithItems).not.toHaveBeenCalled();

    readings.awaitFreshWithItems.mockResolvedValue({
      reading: {
        id: 'reading-1',
        reading: READING.reading,
        fresh: true,
        items: [],
      },
      outcome: 'read',
      waitedMs: 1_000,
    });
    await expect(
      service.readingFor('auth0|u', { deadline: 123 }),
    ).resolves.toBeNull();
  });

  it('has no reading before the first one is done', async () => {
    readings.currentWithItems.mockResolvedValue(null);

    await expect(service.readingFor('auth0|u')).resolves.toBeNull();
  });

  it('treats a reading with skills but no skill items as no reading', async () => {
    readings.currentWithItems.mockResolvedValue({
      id: 'reading-1',
      reading: READING.reading,
      fresh: true,
      items: [],
    });

    await expect(service.readingFor('auth0|u')).resolves.toBeNull();
  });

  it('keeps a reading that lists no skills, which has no skill items to find', async () => {
    const noSkills = { ...READING.reading, skills: [] };
    readings.currentWithItems.mockResolvedValue({
      id: 'reading-1',
      reading: noSkills,
      fresh: true,
      items: [],
    });

    await expect(service.readingFor('auth0|u')).resolves.toEqual({
      readingId: 'reading-1',
      reading: noSkills,
      items: [],
    });
  });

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
  });

  it('makes no embedding call when everything is met exactly', async () => {
    await service.score(
      READING,
      { skills: ['Node.js'], yearsOfExperience: 2 },
      REQUIREMENTS,
    );

    expect(phrases.embed).not.toHaveBeenCalled();
  });
});
