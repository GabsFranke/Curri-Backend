import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import { CV_LEAF_FIELDS } from './cv-fields';
import {
  buildCheckFixture,
  buildEmptyCv,
  classifyValue,
  deleteTargetMessage,
  failureMessage,
  formatCheckReport,
  isRealItemPath,
  photoFailureMessage,
  summarizeCheck,
  worstOf,
} from './template-check.util';

const seen = (editablePath: string | null, visible = true) => ({
  visible,
  editablePath,
});

describe('buildCheckFixture', () => {
  const { data, expected } = buildCheckFixture();

  it('gives every leaf field at least one unique value', () => {
    const values = Object.keys(expected);
    expect(new Set(values).size).toBe(values.length);
    const fields = new Set(Object.values(expected).map((e) => e.field));
    expect([...fields].sort()).toEqual([...CV_LEAF_FIELDS].sort());
  });

  it('fills the photo with the placeholder, outside the expected values', () => {
    expect((data.about_me as { photo: string }).photo).toBe(PLACEHOLDER_PHOTO);
    expect(Object.values(expected).some((e) => e.path.endsWith('photo'))).toBe(
      false,
    );
  });

  it('writes lower case values, two items in each list', () => {
    for (const value of Object.keys(expected)) {
      expect(value).toBe(value.toLowerCase());
    }
    const paths = Object.values(expected)
      .filter((e) => e.field === 'experience.*.highlights.*')
      .map((e) => e.path)
      .sort();
    expect(paths).toEqual([
      'experience.0.highlights.0',
      'experience.0.highlights.1',
      'experience.1.highlights.0',
      'experience.1.highlights.1',
    ]);
  });

  it('puts each value at its concrete path', () => {
    const [value, exp] = Object.entries(expected).find(
      ([, e]) => e.path === 'awards.1.description',
    )!;
    const awards = data.awards as { description: string }[];
    expect(awards[1].description).toBe(value);
    expect(exp.field).toBe('awards.*.description');
  });

  it('shows every section with its title', () => {
    const visibility = data.section_visibility as Record<string, boolean>;
    expect(Object.values(visibility).every(Boolean)).toBe(true);
    expect(Object.keys(visibility)).toContain('volunteer_experience');
    expect(data.section_order).toEqual([]);
    expect(
      (data.section_metadata as Record<string, { title: string }>).skills.title,
    ).toEqual(expect.any(String));
  });

  it('builds an empty CV with every section on and no content', () => {
    const empty = buildEmptyCv();
    expect(Object.keys(empty).sort()).toEqual([
      'section_order',
      'section_visibility',
    ]);
  });
});

describe('classifyValue', () => {
  it('is ok when every instance is visible and at the exact path', () => {
    expect(
      classifyValue('a.0.b', [seen('a.0.b'), seen('a.0.b')], false),
    ).toEqual({ status: 'ok' });
  });

  it('is missing with no instance and no link', () => {
    expect(classifyValue('a.0.b', [], false)).toEqual({ status: 'missing' });
  });

  it('is link_only with no text but a link address', () => {
    expect(classifyValue('a.0.b', [], true)).toEqual({ status: 'link_only' });
  });

  it('is hidden when any instance is not visible', () => {
    expect(
      classifyValue('a.0.b', [seen('a.0.b'), seen('a.0.b', false)], false)
        .status,
    ).toBe('hidden');
  });

  it('is not_editable for a wrong path, naming it', () => {
    expect(classifyValue('a.0.b', [seen('a.0.c')], false)).toEqual({
      status: 'not_editable',
      found: 'a.0.c',
    });
  });

  it('is not_editable with nothing found when no data-editable surrounds it', () => {
    expect(classifyValue('a.0.b', [seen(null)], false)).toEqual({
      status: 'not_editable',
      found: undefined,
    });
  });

  it('treats a prefix of the path as wrong', () => {
    expect(classifyValue('a.0.b', [seen('a.0')], false).status).toBe(
      'not_editable',
    );
  });
});

describe('worstOf', () => {
  it('picks the worst status of a field', () => {
    expect(
      worstOf([
        { status: 'ok' },
        { status: 'link_only' },
        { status: 'hidden' },
        { status: 'missing' },
      ]).status,
    ).toBe('missing');
    expect(worstOf([{ status: 'ok' }, { status: 'ok' }]).status).toBe('ok');
    expect(
      worstOf([
        { status: 'link_only' },
        { status: 'not_editable', found: 'x' },
      ]),
    ).toEqual({ status: 'not_editable', found: 'x' });
  });
});

describe('failureMessage', () => {
  it('has no message for ok', () => {
    expect(failureMessage({ path: 'a', status: 'ok' })).toBeNull();
  });

  it('says what to do for each failure', () => {
    expect(
      failureMessage({ path: 'awards.*.description', status: 'missing' }),
    ).toMatch(/^awards\.\*\.description is not on the page\. Print it with/);
    expect(failureMessage({ path: 'x', status: 'hidden' })).toMatch(
      /^x is on the page but cannot be seen.*Change the CSS/,
    );
    expect(failureMessage({ path: 'x', status: 'link_only' })).toMatch(
      /only appears inside a link address\. Print it as the text/,
    );
    expect(
      failureMessage({ path: 'x', status: 'not_editable', found: 'y.0.z' }),
    ).toMatch(/edits "y\.0\.z" instead.*of its own.*joinArray.*nests them/);
    expect(failureMessage({ path: 'x', status: 'not_editable' })).toMatch(
      /cannot be edited\. Print it as its own plain \{\{field\}\}/,
    );
  });

  it('never tells the author to write an editing attribute', () => {
    const statuses = [
      'missing',
      'hidden',
      'link_only',
      'not_editable',
    ] as const;
    const messages = [
      ...statuses.map((status) => failureMessage({ path: 'x', status })),
      failureMessage({ path: 'x', status: 'not_editable', found: 'y' }),
      ...(['hidden', 'covered', 'not_editable', 'as_text'] as const).map(
        photoFailureMessage,
      ),
      deleteTargetMessage(['oops'], 3),
    ];
    for (const message of messages) {
      expect(message).not.toMatch(/(add|write|give|needs?|set)[^.]*data-/i);
    }
  });
});

describe('deleteTargetMessage', () => {
  it('names the counts and the wrong paths, and the causes', () => {
    const message = deleteTargetMessage(['oops', 'oops', 'x'], 5);
    expect(message).toContain('3 of 5 list items cannot be deleted');
    expect(message).toContain('(oops, x)');
    expect(message).toMatch(/data-deletable-item or data-path of its own/);
    expect(message).toMatch(/more than one element/);
    expect(message).toMatch(/single element/);
  });
});

describe('isRealItemPath', () => {
  it('accepts concrete list item paths', () => {
    expect(isRealItemPath('experience.0')).toBe(true);
    expect(isRealItemPath('experience.12.highlights.1')).toBe(true);
    expect(isRealItemPath('about_me.links.0')).toBe(true);
    expect(isRealItemPath('skills.categorized.1')).toBe(true);
  });

  it('refuses a missing path, a field, a bad section or an unrendered index', () => {
    expect(isRealItemPath(null)).toBe(false);
    expect(isRealItemPath('')).toBe(false);
    expect(isRealItemPath('experience')).toBe(false);
    expect(isRealItemPath('experience.0.title')).toBe(false);
    expect(isRealItemPath('nonsense.0')).toBe(false);
    expect(isRealItemPath('experience.{{@index}}')).toBe(false);
  });
});

describe('photoFailureMessage', () => {
  it('has no message for none and ok', () => {
    expect(photoFailureMessage('none')).toBeNull();
    expect(photoFailureMessage('ok')).toBeNull();
  });

  it.each(['hidden', 'covered', 'not_editable', 'as_text'] as const)(
    'gives an instruction naming the photo field for %s',
    (status) => {
      expect(photoFailureMessage(status)).toContain('about_me.photo');
    },
  );
});

describe('summarizeCheck', () => {
  const stored = {
    passed: false,
    photo: 'covered',
    fields: [
      { path: 'a', status: 'ok' },
      { path: 'b', status: 'missing' },
      { path: 'c', status: 'hidden' },
      { path: 'd', status: 'link_only' },
      { path: 'e', status: 'not_editable', found: 'x' },
      { path: 'f', status: 'not_editable' },
    ],
    missing: ['b'],
    overflowPx: 0,
  };

  it('is null when no report is stored', () => {
    expect(summarizeCheck(null)).toBeNull();
    expect(summarizeCheck(undefined)).toBeNull();
    expect(summarizeCheck('report')).toBeNull();
    expect(summarizeCheck([])).toBeNull();
  });

  it('sorts the fields by status and passes the photo on', () => {
    expect(summarizeCheck(stored)).toEqual({
      missing_fields: ['b', 'c', 'd'],
      not_editable_fields: ['e', 'f'],
      photo: 'covered',
      render_failed: false,
    });
  });

  it('falls back to none for a report stored before the photo field', () => {
    const { photo: _photo, ...old } = stored;
    expect(summarizeCheck(old)?.photo).toBe('none');
    expect(summarizeCheck({ ...stored, photo: 'bogus' })?.photo).toBe('none');
  });

  it('flags a template that did not render', () => {
    expect(
      summarizeCheck({ passed: false, fields: [], renderError: 'boom' }),
    ).toEqual({
      missing_fields: [],
      not_editable_fields: [],
      photo: 'none',
      render_failed: true,
    });
  });

  it('survives a report with no field list', () => {
    expect(summarizeCheck({})).toEqual({
      missing_fields: [],
      not_editable_fields: [],
      photo: 'none',
      render_failed: false,
    });
  });
});

describe('formatCheckReport', () => {
  const base = {
    passed: true,
    photo: 'none' as const,
    missing: [],
    overflowPx: 0,
  };

  it('says in one line that every field shows and can be edited', () => {
    expect(formatCheckReport(base)).toBe(
      '# Template check: passed\n\nEvery field shows on the page and can be edited.\n',
    );
  });

  it('adds the photo status when the template has a spot', () => {
    expect(formatCheckReport({ ...base, photo: 'ok' })).toContain(
      'The photo spot works',
    );
  });

  it('lists one bullet per failure', () => {
    const text = formatCheckReport({
      ...base,
      passed: false,
      missing: ['first thing', 'second thing'],
    });
    expect(text).toMatch(/^# Template check: not passed/);
    expect(text).toContain('- first thing\n- second thing\n');
    expect(text).not.toContain('Every field shows');
  });

  it('warns about overflow whether or not the check passed', () => {
    expect(formatCheckReport({ ...base, overflowPx: 120 })).toMatch(
      /Warning: the page is 120 px wider than the 794 px A4 page/,
    );
    expect(
      formatCheckReport({
        ...base,
        passed: false,
        missing: ['x'],
        overflowPx: 5,
      }),
    ).toContain('Warning');
    expect(formatCheckReport(base)).not.toContain('Warning');
  });
});
