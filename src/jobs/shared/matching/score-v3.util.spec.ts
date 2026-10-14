import { SkillMatcherService } from './skill-matcher.service';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
  MAX_SUMMARY_CHARS,
  ROLE_CATEGORY_LABELS,
  type MatchV3Score,
  V3_MATCH_THRESHOLD,
  V3_WEIGHTS,
  type V3Candidate,
  type V3Requirements,
  type V3RequirementVerdict,
  cosineSimilarity,
  requirementAlternatives,
  scoreJobV3,
  scoreSummary,
  v3QueryPhrases,
} from './score-v3.util';

const matcher = new SkillMatcherService();

const TS_EVIDENCE = 'Built the billing API in TypeScript.';
const PG_EVIDENCE = 'Designed the PostgreSQL schema.';

const candidate = (overrides: Partial<V3Candidate> = {}): V3Candidate => ({
  readingId: 'reading-1',
  basedOnSkillsOnly: false,
  reading: {
    skills: [
      { name: 'TypeScript', aliases: ['TS'], evidence: TS_EVIDENCE },
      { name: 'PostgreSQL', aliases: [], evidence: PG_EVIDENCE },
      { name: 'React', aliases: [], evidence: 'Built the dashboard.' },
    ],
    roleStrengths: { backend: 90, frontend: 40, qa: 0 },
    seniority: 'mid',
    statedYears: 3,
  },
  items: [
    {
      kind: 'skill',
      text: `TypeScript (TS): ${TS_EVIDENCE}`,
      evidence: TS_EVIDENCE,
      embedding: [1, 0, 0],
    },
    {
      kind: 'skill',
      text: `PostgreSQL: ${PG_EVIDENCE}`,
      evidence: PG_EVIDENCE,
      embedding: [0, 1, 0],
    },
    { kind: 'industry', text: 'Fintech', evidence: null, embedding: [0, 0, 1] },
    {
      kind: 'narrative',
      text: 'Led the payments team.',
      evidence: null,
      embedding: [0, 0.6, 0.8],
    },
  ],
  profileSkills: ['Docker'],
  datedYears: 1.5,
  ...overrides,
});

const requirements = (
  overrides: Partial<V3Requirements> = {},
): V3Requirements => ({
  mustHaveSkills: ['TypeScript', 'SQL databases', 'Kubernetes'],
  niceToHaveSkills: ['Docker', 'Go'],
  minYearsExperience: 4,
  seniorityLevel: 'senior',
  roleCategory: 'backend',
  ...overrides,
});

const VECTORS = new Map<string, number[]>([
  ['SQL databases', [0.2, 0.9, 0]],
  ['Kubernetes', [0.3, 0.1, 0.95]],
  ['Go', [0, 0, 1]],
  ['React Native', [0.3, 0.1, 0.9]],
  ['Kafka', [0, 0.1, 1]],
  ['RabbitMQ', [0.1, 0.3, 0]],
  ['experience in fintech', [0, 0, 1]],
  ['experience in people management', [1, 0, 0.1]],
]);

describe('score v3', () => {
  it('has the frozen threshold and weights, and the current versions', () => {
    expect(V3_MATCH_THRESHOLD).toBe(0.4);
    expect(MATCH_SCORE_VERSION).toBe(2);
    expect(MATCH_SCORER_VERSION).toBe(1);
    expect(V3_WEIGHTS).toEqual({
      must: 0.5,
      nice: 0.15,
      experience: 0.15,
      role: 0.1,
    });
  });

  it('computes the cosine similarity', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 2])).toBe(0);
    expect(cosineSimilarity([3, 4], [6, 8])).toBeCloseTo(1, 10);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });

  it("splits alternatives with the matcher's splitter", () => {
    expect(requirementAlternatives('Kafka or RabbitMQ')).toEqual([
      'Kafka',
      'RabbitMQ',
    ]);
    expect(requirementAlternatives('Celery or similar')).toEqual(['Celery']);
    expect(requirementAlternatives(' CI/CD ')).toEqual(['CI/CD']);
    expect(requirementAlternatives('  ')).toEqual([]);
  });

  it('asks for embeddings of the requirements the exact pass leaves unmet', () => {
    expect(
      v3QueryPhrases(
        candidate(),
        requirements({
          mustHaveSkills: ['TS', 'Kafka or RabbitMQ', 'React Native'],
          niceToHaveSkills: ['Docker', 'Kafka'],
          otherRequirements: ['experience in fintech'],
        }),
        matcher,
      ),
    ).toEqual(['Kafka', 'RabbitMQ', 'React Native', 'experience in fintech']);
  });

  it('stores the whole verdict, the parts, their inputs and the summary (version 2)', () => {
    const score = scoreJobV3(candidate(), requirements(), VECTORS, matcher);

    // must 2 of 3 met, nice 1 of 2, experience min(3 / 4, level fit 100),
    // role 90 x 100 / 100: (66.7 x .5 + 50 x .15 + 75 x .15 + 90 x .1) / .9.
    expect(score).toStrictEqual({
      version: MATCH_SCORE_VERSION,
      readingId: 'reading-1',
      threshold: 0.4,
      overall: 68,
      parts: { must: (2 / 3) * 100, nice: 50, experience: 75, role: 90 },
      requirements: [
        {
          text: 'TypeScript',
          kind: 'must',
          core: false,
          verdict: 'met',
          via: 'exact',
          similarity: null,
          evidence: TS_EVIDENCE,
        },
        {
          text: 'SQL databases',
          kind: 'must',
          core: false,
          verdict: 'met',
          via: 'embedding',
          similarity: 0.9762,
          evidence: PG_EVIDENCE,
        },
        {
          text: 'Kubernetes',
          kind: 'must',
          core: false,
          verdict: 'missing',
          via: null,
          similarity: 0.2996,
          evidence: null,
        },
        {
          text: 'Docker',
          kind: 'nice',
          core: false,
          verdict: 'met',
          via: 'exact',
          similarity: null,
          // A SKILLS name of the profile: the reading has no evidence for it.
          evidence: null,
        },
        {
          text: 'Go',
          kind: 'nice',
          core: false,
          verdict: 'missing',
          via: null,
          similarity: 0,
          evidence: null,
        },
      ],
      experience: {
        years: 3,
        statedYears: 3,
        datedYears: 1.5,
        level: 'mid',
        minYears: 4,
        jobLevel: 'senior',
      },
      role: { category: 'backend', strength: 90, levelFit: 100 },
      summary:
        'You meet 2 of 3 must-have requirements (missing Kubernetes); below the 4+ years asked.',
      basedOnSkillsOnly: false,
    });
    expect(JSON.parse(JSON.stringify(score))).toStrictEqual(score);
  });

  it('scores a fallback reading: no reading id, no seniority, based on skills only', () => {
    const score = scoreJobV3(
      candidate({
        readingId: null,
        basedOnSkillsOnly: true,
        reading: { ...candidate().reading, seniority: null, statedYears: null },
      }),
      requirements(),
      VECTORS,
      matcher,
    );

    expect(score).toMatchObject({
      readingId: null,
      basedOnSkillsOnly: true,
      experience: { level: null, years: 1.5 },
    });
    expect(score.overall).toBeGreaterThan(0);
  });

  it('matches an alias exactly, with its skill evidence', () => {
    const score = scoreJobV3(
      candidate(),
      requirements({ mustHaveSkills: ['ts'] }),
      VECTORS,
      matcher,
    );
    expect(score.requirements[0]).toMatchObject({
      verdict: 'met',
      via: 'exact',
      evidence: TS_EVIDENCE,
    });
  });

  it('does not credit React for React Native (restricted substring pass)', () => {
    const score = scoreJobV3(
      candidate(),
      requirements({ mustHaveSkills: ['React Native'] }),
      VECTORS,
      matcher,
    );
    expect(score.requirements[0]).toMatchObject({
      verdict: 'missing',
      via: null,
    });
  });

  it('takes the best alternative', () => {
    const score = scoreJobV3(
      candidate(),
      requirements({ mustHaveSkills: ['Kafka or RabbitMQ'] }),
      VECTORS,
      matcher,
    );
    // RabbitMQ [0.1, 0.3, 0] against PostgreSQL [0, 1, 0]: 0.9487.
    expect(score.requirements[0]).toMatchObject({
      verdict: 'met',
      via: 'embedding',
      similarity: 0.9487,
      evidence: PG_EVIDENCE,
    });
  });

  describe('at the threshold', () => {
    // The query [3, 4, 0, 0] has norm 5; against [2, 1, 4, 2] (norm 5) the
    // cosine is 10 / 25, exactly 0.4.
    const QUERY = new Map([['Kafka', [3, 4, 0, 0]]]);
    const onlySkill = (embedding: number[]) =>
      candidate({
        items: [
          {
            kind: 'skill',
            text: 'Message queues: Ran the event bus.',
            evidence: 'Ran the event bus.',
            embedding,
          },
        ],
      });
    const kafka = (embedding: number[]) =>
      scoreJobV3(
        onlySkill(embedding),
        requirements({ mustHaveSkills: ['Kafka'], niceToHaveSkills: [] }),
        QUERY,
        matcher,
      ).requirements[0];

    it('meets a requirement whose only candidate item is exactly 0.40 away', () => {
      expect(kafka([2, 1, 4, 2])).toEqual({
        text: 'Kafka',
        kind: 'must',
        core: false,
        verdict: 'met',
        via: 'embedding',
        similarity: 0.4,
        evidence: 'Ran the event bus.',
      });
    });

    it('misses one just below 0.40', () => {
      expect(kafka([2, 1, 4, 2.01])).toEqual({
        text: 'Kafka',
        kind: 'must',
        core: false,
        verdict: 'missing',
        via: null,
        similarity: 0.3997,
        evidence: null,
      });
    });
  });

  it('matches other requirements against every item, skill requirements only against skills', () => {
    const score = scoreJobV3(
      candidate(),
      requirements({
        mustHaveSkills: ['Go'],
        otherRequirements: [
          'experience in fintech',
          'experience in people management',
        ],
      }),
      VECTORS,
      matcher,
    );
    expect(
      score.requirements.map(({ text, kind, verdict, evidence }) => ({
        text,
        kind,
        verdict,
        evidence,
      })),
    ).toEqual([
      // "Go" is [0, 0, 1], like the Fintech industry item, but only skills count.
      { text: 'Go', kind: 'must', verdict: 'missing', evidence: null },
      {
        text: 'experience in fintech',
        kind: 'other',
        verdict: 'met',
        evidence: 'Fintech',
      },
      {
        text: 'experience in people management',
        kind: 'other',
        verdict: 'met',
        evidence: TS_EVIDENCE,
      },
      { text: 'Docker', kind: 'nice', verdict: 'met', evidence: null },
      { text: 'Go', kind: 'nice', verdict: 'missing', evidence: null },
    ]);
    // Must pool: Go missing, both other requirements met.
    expect(score.parts.must).toBeCloseTo((2 / 3) * 100, 10);
  });

  it('weighs core skills double in the must-have pool', () => {
    const score = scoreJobV3(
      candidate(),
      requirements({
        mustHaveSkills: ['TypeScript', 'Kubernetes'],
        coreSkills: ['typescript'],
      }),
      VECTORS,
      matcher,
    );
    expect(score.requirements.map((entry) => entry.core)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(score.parts.must).toBeCloseTo((2 / 3) * 100, 10);
  });

  it('leaves out the parts a job does not state and averages the rest', () => {
    const score = scoreJobV3(
      candidate(),
      requirements({
        mustHaveSkills: ['TypeScript', 'Kubernetes'],
        niceToHaveSkills: [],
        minYearsExperience: 0,
        roleCategory: '',
      }),
      VECTORS,
      matcher,
    );
    expect(score.parts).toEqual({
      must: 50,
      nice: null,
      experience: null,
      role: null,
    });
    expect(score.overall).toBe(50);
    expect(score.role).toEqual({
      category: null,
      strength: null,
      levelFit: 100,
    });

    const withRole = scoreJobV3(
      candidate(),
      requirements({
        mustHaveSkills: ['TypeScript', 'Kubernetes'],
        niceToHaveSkills: [],
        minYearsExperience: 0,
        roleCategory: 'frontend',
      }),
      VECTORS,
      matcher,
    );
    // (50 x .5 + 40 x .1) / .6
    expect(withRole.parts.role).toBe(40);
    expect(withRole.overall).toBe(Math.round((50 * 0.5 + 40 * 0.1) / 0.6));
  });

  it('counts the larger of dated and stated years, capped by level fit', () => {
    const score = (reading: Partial<V3Candidate['reading']>, job = {}) =>
      scoreJobV3(
        candidate({
          reading: { ...candidate().reading, ...reading },
        }),
        requirements({ minYearsExperience: 2, ...job }),
        VECTORS,
        matcher,
      );

    expect(score({ statedYears: 3 }).parts.experience).toBe(100);
    // Stated null: the 1.5 dated years count.
    expect(score({ statedYears: null }).parts.experience).toBe(75);
    // A lead posting is two levels above mid: level fit 40 caps both parts.
    const lead = score({ statedYears: 3 }, { seniorityLevel: 'lead' });
    expect(lead.parts.experience).toBe(40);
    expect(lead.parts.role).toBe(36);
    expect(lead.role).toEqual({
      category: 'backend',
      strength: 90,
      levelFit: 40,
    });
  });

  it('reads role strength through the category affinities', () => {
    const role = (roleCategory: string) =>
      scoreJobV3(candidate(), requirements({ roleCategory }), VECTORS, matcher)
        .role.strength;

    // QA is rated 0 (left out); backend 90 relates to QA at 0.3.
    expect(role('qa')).toBe(27);
    // Nothing the reading rates relates to security.
    expect(role('security')).toBe(0);
  });

  it('throws when a phrase it needs has no embedding', () => {
    expect(() =>
      scoreJobV3(
        candidate(),
        requirements({ mustHaveSkills: ['Elixir'] }),
        VECTORS,
        matcher,
      ),
    ).toThrow('No embedding for a requirement phrase');
  });
});

describe('scoreSummary', () => {
  const verdict = (
    text: string,
    met: boolean,
    kind: V3RequirementVerdict['kind'] = 'must',
  ): V3RequirementVerdict => ({
    text,
    kind,
    core: false,
    verdict: met ? 'met' : 'missing',
    via: met ? 'exact' : null,
    similarity: null,
    evidence: null,
  });

  /** A score with the given verdicts, parts and inputs. */
  const summaryOf = (
    requirements: V3RequirementVerdict[],
    overrides: {
      parts?: Partial<MatchV3Score['parts']>;
      experience?: Partial<MatchV3Score['experience']>;
      role?: Partial<MatchV3Score['role']>;
    } = {},
  ): string =>
    scoreSummary({
      version: MATCH_SCORE_VERSION,
      readingId: 'reading-1',
      threshold: 0.4,
      overall: 70,
      parts: {
        must: 50,
        nice: null,
        experience: null,
        role: null,
        ...overrides.parts,
      },
      requirements,
      experience: {
        years: 5,
        statedYears: null,
        datedYears: 5,
        level: 'senior',
        minYears: 0,
        jobLevel: 'senior',
        ...overrides.experience,
      },
      role: {
        category: null,
        strength: null,
        levelFit: 100,
        ...overrides.role,
      },
      basedOnSkillsOnly: false,
    });

  it('counts the met must-have requirements, other requirements included', () => {
    expect(
      summaryOf([
        verdict('TypeScript', true),
        verdict('PostgreSQL', true),
        verdict('Shipping to production', true, 'other'),
        verdict('Figma', false, 'nice'),
      ]),
    ).toBe('You meet 3 of 3 must-have requirements.');
  });

  it('names at most 3 missing requirements and counts the rest', () => {
    expect(
      summaryOf([
        verdict('TypeScript', true),
        verdict('Go', false),
        verdict('Kubernetes', false),
      ]),
    ).toBe('You meet 1 of 3 must-have requirements (missing Go, Kubernetes).');
    expect(
      summaryOf([
        verdict('Go', false),
        verdict('Rust', false),
        verdict('Kafka', false),
        verdict('On-call rotation', false, 'other'),
        verdict('Terraform', false),
      ]),
    ).toBe(
      'You meet 0 of 5 must-have requirements (missing Go, Rust, Kafka and 2 more).',
    );
  });

  it('says the experience fits, or the years asked when they are short', () => {
    const must = [verdict('TypeScript', true)];

    expect(summaryOf(must, { parts: { experience: 100 } })).toBe(
      'You meet 1 of 1 must-have requirements; experience fits.',
    );
    expect(
      summaryOf(must, {
        parts: { experience: 60 },
        experience: { years: 3, minYears: 5 },
      }),
    ).toBe('You meet 1 of 1 must-have requirements; below the 5+ years asked.');
    // Enough years, held back by the level only: nothing is said.
    expect(
      summaryOf(must, {
        parts: { experience: 70 },
        experience: { years: 6, minYears: 5 },
      }),
    ).toBe('You meet 1 of 1 must-have requirements.');
  });

  it('labels each role category as the frontend does', () => {
    expect(ROLE_CATEGORY_LABELS).toEqual({
      frontend: 'Frontend',
      backend: 'Backend',
      fullstack: 'Full stack',
      mobile: 'Mobile',
      data: 'Data',
      ml_ai: 'Machine learning and AI',
      devops_platform: 'DevOps and platform',
      security: 'Security',
      qa: 'QA and testing',
      design: 'Design',
      product: 'Product',
      engineering_management: 'Engineering management',
      other: 'Other',
    });
  });

  it('names the role category when the role fit is below 50', () => {
    const must = [verdict('PyTorch', false)];

    expect(
      summaryOf(must, {
        parts: { experience: 100, role: 30 },
        role: { category: 'ml_ai', strength: 30 },
      }),
    ).toBe(
      'You meet 0 of 1 must-have requirements (missing PyTorch); experience fits; the role (Machine learning and AI) is outside your main work.',
    );
    expect(
      summaryOf(must, {
        parts: { role: 50 },
        role: { category: 'ml_ai', strength: 50 },
      }),
    ).toBe('You meet 0 of 1 must-have requirements (missing PyTorch).');
  });

  it('lists the stated parts when the posting names no must-have requirement', () => {
    expect(
      summaryOf([verdict('Figma', true, 'nice')], {
        parts: { must: null, nice: 100, experience: 100, role: 80 },
        role: { category: 'design', strength: 80 },
      }),
    ).toBe('Matched on nice-to-have skills, experience and role fit.');
    expect(summaryOf([], { parts: { must: null, experience: 100 } })).toBe(
      'Matched on experience.',
    );
  });

  it('cleans requirement names, caps each at 40 characters and counts one left empty', () => {
    const long = 'Distributed systems design at very large scale';

    expect(
      summaryOf([
        verdict('Go\u0000lang', false),
        verdict(long, false),
        verdict('\u0007', false),
      ]),
    ).toBe(
      `You meet 0 of 3 must-have requirements (missing Golang, ${long.slice(0, 40).trimEnd()} and 1 more).`,
    );
  });

  it('keeps the sentence within the cap by dropping whole clauses, never inside a parenthesis', () => {
    const names = Array.from(
      { length: 3 },
      (_, i) => `Requirement number ${i} with a long name`,
    );
    const summary = summaryOf(
      names.map((name) => verdict(name, false)),
      {
        parts: { experience: 10, role: 10 },
        experience: { years: 1, minYears: 12 },
        role: { category: 'engineering_management', strength: 10 },
      },
    );

    // The role clause would take it over 240 characters.
    expect(summary).toBe(
      `You meet 0 of 3 must-have requirements (missing ${names.join(', ')}); below the 12+ years asked.`,
    );
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
  });

  it('collapses the whitespace of requirement names, new lines and tabs too', () => {
    expect(summaryOf([verdict('Go\n\tservices  at\r\n scale', false)])).toBe(
      'You meet 0 of 1 must-have requirements (missing Go services at scale).',
    );
  });
});
