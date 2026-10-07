import {
  CandidateRole,
  describeCandidateRole,
  inferCandidateLevel,
  levelFitScore,
  roleCategoryFitScore,
} from './role-fit.util';

/** The smoke-test candidate: senior frontend now, full stack before. */
const SMOKE_CANDIDATE = {
  currentRoleTitle: 'Senior Frontend Engineer',
  roleTitles: ['Senior Frontend Engineer', 'Full Stack Developer'],
  skills: [
    'React',
    'TypeScript',
    'Node.js',
    'PostgreSQL',
    'Docker',
    'GraphQL',
    'Next.js',
  ],
  yearsOfExperience: 5.9,
};

const candidate = (
  overrides: Partial<typeof SMOKE_CANDIDATE> = {},
): CandidateRole => describeCandidateRole({ ...SMOKE_CANDIDATE, ...overrides });

describe('describeCandidateRole', () => {
  it('weights the current title over past titles and skills', () => {
    const { categories, level } = candidate();

    expect(Object.fromEntries(categories)).toEqual({
      frontend: 100,
      fullstack: 80,
      backend: 80,
      devops_platform: 40,
    });
    expect(level).toBe('senior');
  });

  it('lets a management title stand alone', () => {
    const { categories } = candidate({
      currentRoleTitle: 'Senior Product Manager, Platform',
      roleTitles: ['Senior Product Manager, Platform'],
      skills: [],
    });

    expect(Object.fromEntries(categories)).toEqual({ product: 100 });
  });

  it('infers categories from skills alone when titles are generic', () => {
    const { categories } = candidate({
      currentRoleTitle: 'Software Engineer',
      roleTitles: ['Software Engineer'],
      skills: ['Python', 'Django', 'PostgreSQL', 'Kubernetes'],
    });

    expect(Object.fromEntries(categories)).toEqual({
      backend: 80,
      devops_platform: 40,
    });
  });

  it('knows nothing about an empty profile', () => {
    const { categories, level } = candidate({
      currentRoleTitle: null as unknown as string,
      roleTitles: [],
      skills: [],
      yearsOfExperience: 0,
    });

    expect(categories.size).toBe(0);
    expect(level).toBeNull();
  });
});

describe('roleCategoryFitScore', () => {
  it.each([
    ['frontend', 100],
    ['fullstack', 80],
    ['backend', 80],
    ['devops_platform', 40],
    ['mobile', 50],
    ['ml_ai', 0],
    ['product', 0],
    ['other', 0],
  ])('scores a %p job at %p for the smoke candidate', (category, score) => {
    expect(roleCategoryFitScore(category, candidate())).toBe(score);
  });

  it.each(['', 'Engineering', 'Software Development'])(
    'is neutral for the unknown or generic category %p',
    (category) => {
      expect(roleCategoryFitScore(category, candidate())).toBe(100);
    },
  );

  it('normalizes a legacy free-text category', () => {
    expect(roleCategoryFitScore('Front-end', candidate())).toBe(100);
  });

  it('gives a pure backend candidate only partial credit for full stack', () => {
    const backend = candidate({
      currentRoleTitle: 'Backend Engineer',
      roleTitles: ['Backend Engineer'],
      skills: ['Python'],
    });

    expect(roleCategoryFitScore('backend', backend)).toBe(100);
    expect(roleCategoryFitScore('fullstack', backend)).toBe(60);
    expect(roleCategoryFitScore('frontend', backend)).toBe(0);
  });

  it('scores 0 when nothing is known about the candidate', () => {
    const empty = candidate({
      currentRoleTitle: null as unknown as string,
      roleTitles: [],
      skills: [],
    });

    expect(roleCategoryFitScore('frontend', empty)).toBe(0);
  });
});

describe('inferCandidateLevel', () => {
  it.each([
    ['Senior Frontend Engineer', 5.9, 'senior'],
    ['Staff Engineer', 3, 'lead'],
    ['Junior Developer', 6, 'junior'],
    ['Software Engineer II', 4, 'mid'],
    ['Frontend Engineer', 6, 'senior'],
    ['Frontend Engineer', 3.5, 'mid'],
    ['Frontend Engineer', 1.5, 'junior'],
    ['Frontend Engineer', 0.5, 'entry'],
    [null, 0, null],
  ])('reads %p with %p years as %p', (title, years, level) => {
    expect(inferCandidateLevel(title, years)).toBe(level);
  });
});

describe('levelFitScore', () => {
  it.each([
    ['senior', 'senior', 100],
    ['senior', 'lead', 100],
    ['senior', 'mid', 100],
    ['senior', 'junior', 40],
    ['junior', 'senior', 40],
    ['senior', 'entry', 10],
    ['entry', 'executive', 10],
  ] as const)(
    'scores a %p candidate for a %p role at %p',
    (level, job, score) => {
      expect(levelFitScore(job, { categories: new Map(), level })).toBe(score);
    },
  );

  it('is neutral when the candidate level is unknown', () => {
    expect(
      levelFitScore('junior', { categories: new Map(), level: null }),
    ).toBe(100);
  });
});
