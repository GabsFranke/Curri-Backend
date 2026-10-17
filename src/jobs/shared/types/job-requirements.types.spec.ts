import {
  LlmExtractedRequirementsSchema,
  MAX_MUST_HAVE_SKILLS,
  MAX_NICE_TO_HAVE_SKILLS,
  ROLE_CATEGORIES,
  normalizeRoleCategory,
  normalizeSeniorityLevel,
} from './job-requirements.types';

/** A valid model reply in the shape the extraction prompt asks for. */
const reply = (overrides: Record<string, unknown> = {}) => ({
  mustHaveSkills: ['React', 'TypeScript'],
  niceToHaveSkills: ['GraphQL'],
  minYearsExperience: 5,
  seniorityLevel: 'senior',
  domain: 'Healthcare',
  roleCategory: 'frontend',
  confidence: 0.9,
  ...overrides,
});

describe('normalizeSeniorityLevel', () => {
  it.each([
    ['senior', 'senior'],
    ['mid-senior', 'senior'],
    ['Mid-Senior level', 'senior'],
    ['Sr.', 'senior'],
    ['sr', 'senior'],
    ['jr', 'junior'],
    ['Junior', 'junior'],
    ['principal', 'lead'],
    ['Staff', 'lead'],
    ['intern', 'entry'],
    ['Graduate', 'entry'],
    ['entry-level', 'entry'],
    ['Mid level', 'mid'],
    ['Head of Engineering', 'executive'],
  ])('maps %p to %p', (input, expected) => {
    expect(normalizeSeniorityLevel(input)).toBe(expected);
  });

  it.each(['unknown', '', 'not specified', 42, null, undefined])(
    'returns null for %p',
    (input) => {
      expect(normalizeSeniorityLevel(input)).toBeNull();
    },
  );

  it('does not read inherited object keys as levels', () => {
    expect(normalizeSeniorityLevel('constructor')).toBeNull();
  });
});

describe('normalizeRoleCategory', () => {
  it.each(ROLE_CATEGORIES.map((category) => [category]))(
    'keeps the enum value %p',
    (category) => {
      expect(normalizeRoleCategory(category)).toBe(category);
    },
  );

  it.each([
    ['Frontend', 'frontend'],
    ['Front-end', 'frontend'],
    ['Frontend Engineering', 'frontend'],
    ['Full Stack', 'fullstack'],
    ['Back End', 'backend'],
    ['ML/AI', 'ml_ai'],
    ['AI/ML', 'ml_ai'],
    ['Machine Learning', 'ml_ai'],
    ['DevOps', 'devops_platform'],
    ['devops platform', 'devops_platform'],
    ['Data Science', 'data'],
    ['UI/UX Design', 'design'],
    ['Product Management', 'product'],
    ['Engineering Manager', 'engineering_management'],
  ])('maps the near-miss %p to %p', (input, expected) => {
    expect(normalizeRoleCategory(input)).toBe(expected);
  });

  it.each(['Engineering', 'Software Development', '', '  ', null, 7])(
    'treats the generic or missing category %p as unknown',
    (input) => {
      expect(normalizeRoleCategory(input)).toBe('');
    },
  );

  it.each(['Nursing', 'Sales', 'constructor'])(
    'maps the unrelated category %p to other',
    (input) => {
      expect(normalizeRoleCategory(input)).toBe('other');
    },
  );
});

describe('LlmExtractedRequirementsSchema', () => {
  it('accepts a well-formed reply unchanged', () => {
    expect(LlmExtractedRequirementsSchema.parse(reply())).toEqual(reply());
  });

  it('repairs "mid-senior" instead of failing the enum', () => {
    expect(
      LlmExtractedRequirementsSchema.parse(
        reply({ seniorityLevel: 'mid-senior' }),
      ).seniorityLevel,
    ).toBe('senior');
  });

  it('turns an unknown seniority into mid with lower confidence', () => {
    const parsed = LlmExtractedRequirementsSchema.parse(
      reply({ seniorityLevel: 'unknown', confidence: 0.9 }),
    );

    expect(parsed.seniorityLevel).toBe('mid');
    expect(parsed.confidence).toBeCloseTo(0.7, 10);
  });

  it('treats a missing seniority like an unknown one', () => {
    const { seniorityLevel, ...withoutSeniority } = reply();
    void seniorityLevel;

    const parsed = LlmExtractedRequirementsSchema.parse(withoutSeniority);

    expect(parsed.seniorityLevel).toBe('mid');
    expect(parsed.confidence).toBeCloseTo(0.7, 10);
  });

  it('maps the role category onto the enum', () => {
    expect(
      LlmExtractedRequirementsSchema.parse(reply({ roleCategory: 'Front-end' }))
        .roleCategory,
    ).toBe('frontend');
    expect(
      LlmExtractedRequirementsSchema.parse(
        reply({ roleCategory: 'Engineering' }),
      ).roleCategory,
    ).toBe('');
    expect(
      LlmExtractedRequirementsSchema.parse(reply({ roleCategory: undefined }))
        .roleCategory,
    ).toBe('');
  });

  it.each([
    ['3+', 3],
    ['3-5 years', 3],
    ['5 years', 5],
    [2.5, 2],
    [null, 0],
    [undefined, 0],
    ['not stated', 0],
    [-2, 0],
    [80, 50],
  ])('reads minYearsExperience %p as %p', (input, expected) => {
    expect(
      LlmExtractedRequirementsSchema.parse(reply({ minYearsExperience: input }))
        .minYearsExperience,
    ).toBe(expected);
  });

  it.each([
    ['0.8', 0.8],
    [85, 0.85],
    ['85%', 0.85],
  ])('reads confidence %p as %p', (input, expected) => {
    expect(
      LlmExtractedRequirementsSchema.parse(reply({ confidence: input }))
        .confidence,
    ).toBeCloseTo(expected, 10);
  });

  it('still rejects a reply without a usable confidence', () => {
    expect(() =>
      LlmExtractedRequirementsSchema.parse(reply({ confidence: 'high' })),
    ).toThrow();
  });

  it('accepts a reply with no must-have skills: a vague posting names none', () => {
    expect(
      LlmExtractedRequirementsSchema.parse(
        reply({ mustHaveSkills: [], niceToHaveSkills: [] }),
      ),
    ).toEqual(
      expect.objectContaining({ mustHaveSkills: [], niceToHaveSkills: [] }),
    );
  });

  it.each([
    ['objects', [{ skill: 'Go' }]],
    ['blank strings', ['  ', '']],
    ['numbers and nulls', [42, null]],
  ])(
    'rejects a non-empty skill list of %s: a malformed reply, not a posting with no skills',
    (_label, skills) => {
      for (const field of ['mustHaveSkills', 'niceToHaveSkills']) {
        const parsed = LlmExtractedRequirementsSchema.safeParse(
          reply({ [field]: skills }),
        );
        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues).toEqual([
          expect.objectContaining({
            path: [field],
            message: 'A non-empty list with no skill name',
          }),
        ]);
      }
    },
  );

  it('keeps a nice-to-have list that only repeats must-haves, as an empty list', () => {
    expect(
      LlmExtractedRequirementsSchema.parse(
        reply({ mustHaveSkills: ['React'], niceToHaveSkills: ['react'] }),
      ),
    ).toEqual(
      expect.objectContaining({
        mustHaveSkills: ['React'],
        niceToHaveSkills: [],
      }),
    );
  });

  it('still rejects must-have skills that are missing or not a list', () => {
    expect(() =>
      LlmExtractedRequirementsSchema.parse(
        reply({ mustHaveSkills: undefined }),
      ),
    ).toThrow();
    expect(() =>
      LlmExtractedRequirementsSchema.parse(reply({ mustHaveSkills: 'React' })),
    ).toThrow();
  });

  it('trims, de-duplicates and caps the skill lists', () => {
    const must = Array.from({ length: 14 }, (_, i) => `Skill ${i}`);
    const nice = Array.from({ length: 12 }, (_, i) => `Bonus ${i}`);

    const parsed = LlmExtractedRequirementsSchema.parse(
      reply({
        mustHaveSkills: ['  React ', 'react', ...must],
        niceToHaveSkills: ['REACT', ' Next.js ', 'next.js', ...nice],
      }),
    );

    expect(parsed.mustHaveSkills).toHaveLength(MAX_MUST_HAVE_SKILLS);
    expect(parsed.mustHaveSkills[0]).toBe('React');
    expect(parsed.niceToHaveSkills).toHaveLength(MAX_NICE_TO_HAVE_SKILLS);
    // A nice-to-have that repeats a must-have is dropped.
    expect(parsed.niceToHaveSkills.slice(0, 2)).toEqual(['Next.js', 'Bonus 0']);
  });

  it('defaults a missing nice-to-have list and domain', () => {
    const parsed = LlmExtractedRequirementsSchema.parse(
      reply({ niceToHaveSkills: undefined, domain: undefined }),
    );

    expect(parsed.niceToHaveSkills).toEqual([]);
    expect(parsed.domain).toBe('');
  });
});
