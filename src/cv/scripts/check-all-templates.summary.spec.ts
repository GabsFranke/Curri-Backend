import {
  exitCodeFor,
  formatRow,
  summarize,
} from './check-all-templates.summary';
import type { CheckRow } from './check-all-templates.summary';
import type { TemplateCheckReport } from '../template-check.service';

function report(
  missing: string[],
  overrides: Partial<TemplateCheckReport> = {},
): TemplateCheckReport {
  return {
    passed: missing.length === 0,
    fields: [
      { path: 'about_me.name', status: 'ok' },
      ...missing.map((path) => ({ path, status: 'missing' as const })),
    ],
    photo: 'none',
    missing: missing.map((p) => `show ${p}`),
    overflowPx: 0,
    scripts: 0,
    emptyCvRenders: true,
    deleteTargets: { total: 0, invalid: [] },
    ...overrides,
  };
}

const rows: CheckRow[] = [
  { id: 'a', seeded: true, isPublic: true, report: report([]) },
  {
    id: 'b',
    seeded: false,
    isPublic: false,
    report: report(['about_me.email', 'skills.items']),
  },
  {
    id: 'c',
    seeded: false,
    isPublic: false,
    report: report(['about_me.email']),
  },
  {
    id: 'd',
    seeded: false,
    isPublic: true,
    report: report([], {
      passed: false,
      renderError: 'Parse error on line 3',
    }),
  },
  { id: 'e', seeded: false, isPublic: false, checkError: 'Chrome crashed' },
];

describe('check-all-templates summary', () => {
  it('formats a row with its kind, result and missing field names', () => {
    expect(formatRow(rows[0])).toBe('a seeded public passed');
    expect(formatRow(rows[1])).toBe(
      'b user private failed missing: about_me.email, skills.items',
    );
    expect(formatRow(rows[3])).toBe('d user public failed (does not render)');
    expect(formatRow(rows[4])).toBe(
      'e user private CHECK FAILED: Chrome crashed',
    );
  });

  it('says why a template failed when no field is missing', () => {
    const row = (overrides: Partial<TemplateCheckReport>): CheckRow => ({
      id: 'f',
      seeded: false,
      isPublic: false,
      report: report([], { passed: false, ...overrides }),
    });
    expect(formatRow(row({ photo: 'covered' }))).toBe(
      'f user private failed photo: covered',
    );
    expect(
      formatRow(row({ deleteTargets: { total: 8, invalid: ['a', 'b'] } })),
    ).toBe('f user private failed delete targets: 2 of 8 invalid');
    expect(formatRow(row({ scripts: 2 }))).toBe(
      'f user private failed scripts: 2',
    );
    expect(formatRow(row({ emptyCvRenders: false }))).toBe(
      'f user private failed throws on an empty CV',
    );
    expect(formatRow({ ...rows[0], report: report([], { photo: 'ok' }) })).toBe(
      'a seeded public passed',
    );
  });

  it('counts passed and failed among the templates that could be checked', () => {
    const text = summarize(rows);
    expect(text).toContain('Templates: 5');
    expect(text).toContain('Passed: 1');
    expect(text).toContain('Failed: 3');
  });

  it('lists the most commonly missing fields first', () => {
    expect(summarize(rows)).toContain(
      'Most commonly missing fields: about_me.email (2), skills.items (1)',
    );
  });

  it('names the templates with render errors and those that could not be checked', () => {
    const text = summarize(rows);
    expect(text).toContain('Render errors: 1 (d)');
    expect(text).toContain('Could not be checked at all: 1 (e)');
  });

  it('reports none when everything passes', () => {
    const text = summarize([rows[0]]);
    expect(text).toContain('Most commonly missing fields: none');
    expect(text).toContain('Render errors: 0');
    expect(text).toContain('Could not be checked at all: 0');
  });

  it('prints no CV data, names or owners: only ids, kinds and field names', () => {
    const output = [...rows.map(formatRow), summarize(rows)].join('\n');
    expect(output).not.toMatch(/auth0|<|{{|qa\d{4}q/);
  });
});

describe('exitCodeFor', () => {
  const checked: CheckRow = {
    id: 'a',
    seeded: true,
    isPublic: true,
    report: report([]),
  };
  const failedCheck: CheckRow = {
    id: 'b',
    seeded: true,
    isPublic: true,
    checkError: 'no Chrome',
  };
  const failedTemplate: CheckRow = {
    id: 'c',
    seeded: true,
    isPublic: true,
    report: report(['about_me.email']),
  };

  it('is 1 when no template could be checked at all', () => {
    expect(exitCodeFor([failedCheck, { ...failedCheck, id: 'd' }])).toBe(1);
  });

  it('is 0 when some template was checked', () => {
    expect(exitCodeFor([failedCheck, checked])).toBe(0);
  });

  it('is 0 when templates only fail the check, since those are findings', () => {
    expect(exitCodeFor([failedTemplate])).toBe(0);
  });

  it('is 0 when there are no templates', () => {
    expect(exitCodeFor([])).toBe(0);
  });
});
