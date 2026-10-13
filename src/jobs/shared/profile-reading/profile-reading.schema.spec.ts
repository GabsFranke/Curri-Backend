import {
  MAX_READING_INDUSTRIES,
  MAX_READING_SKILLS,
  ProfileReadingReplyError,
  parseProfileReadingReply,
  readingItemDrafts,
} from './profile-reading.schema';

const skill = (name: string, overrides: Record<string, unknown> = {}) => ({
  name,
  aliases: [],
  evidence: `Used ${name} at work.`,
  source: 'work',
  inferred: false,
  ...overrides,
});

const reply = (overrides: Record<string, unknown> = {}) => ({
  skills: [skill('TypeScript', { aliases: ['TS'] })],
  industries: ['Fintech'],
  roleStrengths: { backend: 90, frontend: 40 },
  seniority: 'mid',
  professionalYears: 3.5,
  statedYears: 3,
  yearsNote: 'Counted the job and the course.',
  ...overrides,
});

const parse = (value: unknown) =>
  parseProfileReadingReply(JSON.stringify(value)).reading;

describe('parseProfileReadingReply', () => {
  it('reads a reply, every role category present (missing ones are 0)', () => {
    expect(parse(reply())).toEqual({
      skills: [
        {
          name: 'TypeScript',
          aliases: ['TS'],
          evidence: 'Used TypeScript at work.',
          source: 'work',
          inferred: false,
        },
      ],
      industries: ['Fintech'],
      roleStrengths: {
        frontend: 40,
        backend: 90,
        fullstack: 0,
        mobile: 0,
        data: 0,
        ml_ai: 0,
        devops_platform: 0,
        security: 0,
        qa: 0,
        design: 0,
        product: 0,
        engineering_management: 0,
        other: 0,
      },
      seniority: 'mid',
      statedYears: 3,
      professionalYears: 3.5,
      yearsNote: 'Counted the job and the course.',
    });
  });

  it('reads the JSON inside a code fence or surrounded by prose', () => {
    const json = JSON.stringify(reply());
    expect(
      parseProfileReadingReply('```json\n' + json + '\n```').reading.seniority,
    ).toBe('mid');
    expect(
      parseProfileReadingReply(`Here it is: ${json} Done.`).reading.seniority,
    ).toBe('mid');
  });

  it('caps every list and string, and sanitizes the strings', () => {
    const parsed = parse(
      reply({
        skills: Array.from({ length: 90 }, (_v, index) =>
          skill(`Skill ${index}`, {
            name: `Skill ${index} ${'x'.repeat(100)}`,
            aliases: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'y'.repeat(70), ''],
            evidence: `Line\u0007 one\r\n${'e'.repeat(300)}`,
          }),
        ),
        industries: Array.from(
          { length: 12 },
          (_v, index) => `Industry ${index} ${'i'.repeat(90)}`,
        ),
      }),
    );

    expect(parsed.skills).toHaveLength(MAX_READING_SKILLS);
    const [first] = parsed.skills;
    expect(first.name).toHaveLength(80);
    expect(first.aliases).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(first.evidence).toHaveLength(240);
    expect(first.evidence.startsWith('Line one\n')).toBe(true);
    expect(parsed.industries).toHaveLength(MAX_READING_INDUSTRIES);
    expect(parsed.industries.every((text) => text.length <= 80)).toBe(true);
  });

  it('drops a skill entry that does not fit, keeping the rest, and counts it', () => {
    const { reading: parsed, droppedSkills } = parseProfileReadingReply(
      JSON.stringify(
        reply({
          skills: [
            skill('Go', { source: 'freelance' }),
            skill('   '),
            { name: 'Rust' },
            skill('Python', { inferred: undefined, aliases: undefined }),
          ],
        }),
      ),
    );
    expect(droppedSkills).toBe(3);
    expect(parsed.skills).toEqual([
      {
        name: 'Python',
        aliases: [],
        evidence: 'Used Python at work.',
        source: 'work',
        inferred: false,
      },
    ]);
  });

  it('clamps role strengths outside 0 to 100 instead of rejecting the reading', () => {
    const parsed = parse(
      reply({ roleStrengths: { backend: 120, qa: -5, data: 100.4 } }),
    );
    expect(parsed.roleStrengths).toMatchObject({
      backend: 100,
      qa: 0,
      data: 100,
    });
  });

  it('rounds role strengths and repairs a near-miss seniority', () => {
    const parsed = parse(
      reply({ roleStrengths: { backend: 84.6 }, seniority: 'Mid-level' }),
    );
    expect(parsed.roleStrengths.backend).toBe(85);
    expect(parsed.seniority).toBe('mid');
  });

  it.each([
    [undefined, null],
    [null, null],
    [0, 0],
    [60, 60],
    [61, null],
    [-1, null],
    ['3+', null],
  ])('reads statedYears %p as %p', (statedYears, expected) => {
    expect(parse(reply({ statedYears })).statedYears).toBe(expected);
  });

  it.each([
    ['not JSON', 'not json at all'],
    ['no skills array', JSON.stringify(reply({ skills: 'many' }))],
    [
      'a strength that is not a number',
      JSON.stringify(reply({ roleStrengths: { qa: 'many' } })),
    ],
    ['an unknown seniority', JSON.stringify(reply({ seniority: 'wizard' }))],
  ])(
    'rejects %s with a message that quotes nothing of the reply',
    (_label, text) => {
      let error: unknown;
      try {
        parseProfileReadingReply(text);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(ProfileReadingReplyError);
      const message = (error as Error).message;
      expect(message).not.toMatch(/many|wizard|not json at all|Used /);
    },
  );
});

describe('readingItemDrafts', () => {
  it('embeds skills as "name (aliases): evidence", then industries, then distinct narrative', () => {
    const reading = parse(
      reply({
        skills: [
          skill('TypeScript', { aliases: ['TS', 'TSX'] }),
          skill('Git', { evidence: 'Versioned every project.' }),
        ],
        industries: ['Fintech', 'EdTech'],
      }),
    );

    expect(
      readingItemDrafts(reading, [
        'Built the billing API.',
        ' Built the billing API. ',
        '',
        'Engineer at Acme',
      ]),
    ).toEqual([
      {
        kind: 'skill',
        text: 'TypeScript (TS, TSX): Used TypeScript at work.',
        evidence: 'Used TypeScript at work.',
      },
      {
        kind: 'skill',
        text: 'Git: Versioned every project.',
        evidence: 'Versioned every project.',
      },
      { kind: 'industry', text: 'Fintech', evidence: null },
      { kind: 'industry', text: 'EdTech', evidence: null },
      { kind: 'narrative', text: 'Built the billing API.', evidence: null },
      { kind: 'narrative', text: 'Engineer at Acme', evidence: null },
    ]);
  });
});
