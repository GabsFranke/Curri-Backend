import type { JudgeRequirement } from './match-judge.prompt';
import {
  cleanModelText,
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
  parseJudgeReply,
  toJudgedScore,
  type JudgeReply,
} from './match-judge.reply';

const REPLY = {
  requirements: [
    { id: 'r1', met: true, evidence: 'Built the billing API in TypeScript.' },
    { id: 'r2', met: false, evidence: null },
    { id: 'r3', met: true, evidence: 'Ran Kafka consumers.' },
  ],
  experience: {
    verdict: 'below',
    candidateYears: 3,
    candidateLevel: 'mid',
    note: 'Three years against the five asked.',
  },
  role: { verdict: 'match', note: 'Backend work, as the candidate does.' },
  overall: 58,
  reason: 'Strong skills, but short of the senior level asked.',
};

const LISTED: JudgeRequirement[] = [
  { text: 'TypeScript', kind: 'must' },
  { text: 'Go', kind: 'must' },
  { text: 'Kafka', kind: 'nice' },
];

const POSTING = {
  minYearsExperience: 5,
  seniorityLevel: 'senior' as const,
  roleCategory: 'backend',
};

const reply = (overrides: Partial<JudgeReply> = {}): JudgeReply => ({
  ...(parseJudgeReply(JSON.stringify(REPLY)) as JudgeReply),
  ...overrides,
});

describe('match judge reply', () => {
  it('stores version 3, made by scorer version 2', () => {
    expect(MATCH_SCORE_VERSION).toBe(3);
    expect(MATCH_SCORER_VERSION).toBe(2);
  });

  describe('parseJudgeReply', () => {
    it('reads the JSON object, alone, fenced or with a sentence around it', () => {
      const json = JSON.stringify(REPLY);

      for (const text of [
        json,
        `\`\`\`json\n${json}\n\`\`\``,
        `Here is my verdict:\n${json}\nThanks.`,
      ]) {
        expect(parseJudgeReply(text)).toMatchObject({
          overall: 58,
          reason: REPLY.reason,
          experience: { verdict: 'below' },
          role: { verdict: 'match' },
        });
      }
    });

    it.each([
      ['no JSON', 'I cannot judge this job.'],
      ['broken JSON', '{"overall": 70, "reason": '],
      ['no overall', JSON.stringify({ ...REPLY, overall: undefined })],
      ['no reason', JSON.stringify({ ...REPLY, reason: undefined })],
      [
        'an overall that is not a number',
        JSON.stringify({ ...REPLY, overall: 'high' }),
      ],
      [
        'requirements that are not a list',
        JSON.stringify({ ...REPLY, requirements: 'all met' }),
      ],
    ])('is null for %s', (_label, text) => {
      expect(parseJudgeReply(text)).toBeNull();
    });

    it('drops a malformed experience or role block, keeping the reply', () => {
      const parsed = parseJudgeReply(
        JSON.stringify({
          ...REPLY,
          experience: { verdict: 'unsure' },
          role: 'backend',
        }),
      );

      expect(parsed).toMatchObject({
        overall: 58,
        experience: null,
        role: null,
      });
    });

    it('reads a reply without requirements as none', () => {
      expect(
        parseJudgeReply(JSON.stringify({ ...REPLY, requirements: undefined }))
          ?.requirements,
      ).toEqual([]);
    });
  });

  describe('toJudgedScore', () => {
    it('stores every requirement in order with its verdict, the experience, the role and the reason', () => {
      const { score, leftOut } = toJudgedScore(
        reply(),
        LISTED,
        POSTING,
        'haiku-model',
      );

      expect(leftOut).toBe(0);
      expect(score).toStrictEqual({
        version: 3,
        model: 'haiku-model',
        overall: 58,
        requirements: [
          {
            text: 'TypeScript',
            kind: 'must',
            met: true,
            evidence: 'Built the billing API in TypeScript.',
          },
          { text: 'Go', kind: 'must', met: false, evidence: null },
          {
            text: 'Kafka',
            kind: 'nice',
            met: true,
            evidence: 'Ran Kafka consumers.',
          },
        ],
        experience: {
          verdict: 'below',
          note: 'Three years against the five asked.',
          candidateYears: 3,
          candidateLevel: 'mid',
          requiredYears: 5,
          requiredLevel: 'senior',
        },
        role: {
          verdict: 'match',
          note: 'Backend work, as the candidate does.',
          category: 'backend',
        },
        summary: 'Strong skills, but short of the senior level asked.',
      });
    });

    it('counts a requirement the judge left out as not met, and ignores ids it does not know', () => {
      const { score, leftOut } = toJudgedScore(
        reply({
          requirements: [
            { id: 'r1', met: true, evidence: 'Yes.' },
            { id: 'r1', met: false, evidence: null },
            { id: 'r9', met: true, evidence: 'Unknown.' },
          ],
        }),
        LISTED,
        POSTING,
        'm',
      );

      expect(leftOut).toBe(2);
      expect(score.requirements.map((r) => [r.text, r.met])).toEqual([
        ['TypeScript', true],
        ['Go', false],
        ['Kafka', false],
      ]);
    });

    it('keeps evidence only for a met requirement', () => {
      const { score } = toJudgedScore(
        reply({
          requirements: [
            { id: 'r1', met: false, evidence: 'It looks close.' },
            { id: 'r2', met: true, evidence: '' },
            { id: 'r3', met: true },
          ],
        }),
        LISTED,
        POSTING,
        'm',
      );

      expect(score.requirements.map((r) => r.evidence)).toEqual([
        null,
        null,
        null,
      ]);
    });

    it('cleans every model string and caps evidence at 300, notes at 200 and the summary at 300', () => {
      const long = (n: number) => 'word '.repeat(n);
      const { score } = toJudgedScore(
        reply({
          requirements: [
            { id: 'r1', met: true, evidence: `Shown\u0007 ${long(100)}` },
          ],
          experience: {
            verdict: 'meets',
            candidateYears: 4,
            candidateLevel: 'senior',
            note: long(100),
          },
          role: { verdict: 'adjacent', note: long(100) },
          reason: `A\u0000 ${long(100)}`,
        }),
        LISTED,
        POSTING,
        'm',
      );

      expect(score.requirements[0].evidence).toMatch(/^Shown word/);
      expect(score.summary).toMatch(/^A word/);
      // Each cut at a word, within its cap, ending with "...".
      for (const [text, cap] of [
        [score.requirements[0].evidence!, 300],
        [score.experience!.note, 200],
        [score.role!.note, 200],
        [score.summary, 300],
      ] as const) {
        expect(text.length).toBeLessThanOrEqual(cap);
        expect(text.length).toBeGreaterThan(cap - 10);
        expect(text).toMatch(/ word\.\.\.$/);
      }
    });

    it.each([
      [130, 100],
      [-5, 0],
      [72.6, 73],
      [80, 80],
    ])('clamps overall %p to the integer %p', (overall, expected) => {
      expect(
        toJudgedScore(reply({ overall }), LISTED, POSTING, 'm').score.overall,
      ).toBe(expected);
    });

    it('reads the candidate years and level defensively', () => {
      const experienceOf = (candidateYears: unknown, candidateLevel: unknown) =>
        toJudgedScore(
          reply({
            experience: {
              verdict: 'meets',
              candidateYears: candidateYears as number,
              candidateLevel: candidateLevel as string,
              note: 'x',
            },
          }),
          LISTED,
          POSTING,
          'm',
        ).score.experience;

      expect(experienceOf(7.25, 'Senior')).toMatchObject({
        candidateYears: 7.3,
        candidateLevel: 'senior',
      });
      expect(experienceOf(400, 'wizard')).toMatchObject({
        candidateYears: 60,
        candidateLevel: null,
      });
      expect(experienceOf(-2, null)).toMatchObject({
        candidateYears: 0,
        candidateLevel: null,
      });
      expect(experienceOf(null, undefined)).toMatchObject({
        candidateYears: null,
        candidateLevel: null,
      });
    });

    it('has no required years when the posting asks none, and no role category it cannot name', () => {
      const { score } = toJudgedScore(
        reply(),
        LISTED,
        { minYearsExperience: 0, seniorityLevel: 'mid', roleCategory: '' },
        'm',
      );

      expect(score.experience).toMatchObject({
        requiredYears: null,
        requiredLevel: 'mid',
      });
      expect(score.role?.category).toBeNull();
    });

    it('stores no experience or role the judge did not give', () => {
      const { score } = toJudgedScore(
        reply({ experience: null, role: undefined }),
        LISTED,
        POSTING,
        'm',
      );

      expect(score.experience).toBeNull();
      expect(score.role).toBeNull();
    });
  });

  describe('cleanModelText', () => {
    it('keeps a text of exactly the cap whole, with no ellipsis', () => {
      const text = 'word '.repeat(59) + 'last.';

      expect(text).toHaveLength(300);
      expect(cleanModelText(text, 300)).toBe(text);
    });

    it('cuts a longer text at its last whole word that leaves room for "...", dropping trailing punctuation', () => {
      // The last whitespace that leaves room for "..." follows "four,".
      expect(cleanModelText('one two three four, five six seven', 26)).toBe(
        'one two three four...',
      );
      expect(cleanModelText('one two three: four five six', 18)).toBe(
        'one two three...',
      );
    });

    it('cuts hard when no whitespace falls in the last 40% of the cap', () => {
      expect(cleanModelText(`ab ${'x'.repeat(40)}`, 20)).toBe(
        `ab ${'x'.repeat(14)}...`,
      );
      expect(cleanModelText('x'.repeat(400), 300)).toBe(
        `${'x'.repeat(297)}...`,
      );
    });

    it('never goes over the cap', () => {
      for (const words of [10, 59, 60, 61, 75, 200]) {
        for (const word of ['a', 'word', 'requirement,', 'x'.repeat(37)]) {
          const text = Array.from({ length: words }, () => word).join(' ');
          for (const cap of [200, 300]) {
            const cleaned = cleanModelText(text, cap);
            expect(cleaned.length).toBeLessThanOrEqual(cap);
            expect(cleaned.endsWith('...')).toBe(text.length > cap);
          }
        }
      }
    });

    it('reads an em dash, and an en dash between spaces, as " - " with single spaces', () => {
      expect(cleanModelText('Backend work\u2014payments and APIs', 300)).toBe(
        'Backend work - payments and APIs',
      );
      expect(cleanModelText('Backend work \u2014 payments', 300)).toBe(
        'Backend work - payments',
      );
      expect(cleanModelText('a \u2014 \u2014 b', 300)).toBe('a - - b');
      expect(cleanModelText('\u2014 leading and trailing \u2014', 300)).toBe(
        '- leading and trailing -',
      );
      expect(cleanModelText('remote \u2013 hybrid', 300)).toBe(
        'remote - hybrid',
      );
      // An en dash in a range stays.
      expect(cleanModelText('3\u20135 years', 300)).toBe('3\u20135 years');
      expect(
        cleanModelText('Backend\u2014payments \u2014 APIs', 300),
      ).not.toMatch(/\u2014| {2}/);
    });

    it('replaces the dashes before it applies the cap', () => {
      // 9 characters with the em dash, 11 with " - ": over a cap of 10.
      expect(cleanModelText('abcd\u2014efgh', 10)).toBe('abcd...');
    });

    it('cleans the em dashes of every model string of a score', () => {
      const { score } = toJudgedScore(
        reply({
          requirements: [
            { id: 'r1', met: true, evidence: 'APIs\u2014billing' },
          ],
          experience: {
            verdict: 'meets',
            candidateYears: 4,
            candidateLevel: 'mid',
            note: 'Four years\u2014as asked.',
          },
          role: { verdict: 'match', note: 'Backend \u2014 as before.' },
          reason: 'A fit\u2014a good one.',
        }),
        LISTED,
        POSTING,
        'm',
      );

      expect(score.requirements[0].evidence).toBe('APIs - billing');
      expect(score.experience!.note).toBe('Four years - as asked.');
      expect(score.role!.note).toBe('Backend - as before.');
      expect(score.summary).toBe('A fit - a good one.');
    });
  });
});
