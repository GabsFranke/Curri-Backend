import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import { CV_LEAF_FIELDS } from './cv-fields';
import {
  buildCheckFixture,
  buildEmptyCv,
  classifyValue,
  failureMessage,
  isRealItemPath,
  photoFailureMessage,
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
    ).toBe('awards.*.description is not on the page');
    expect(failureMessage({ path: 'x', status: 'hidden' })).toMatch(
      /^x is on the page but cannot be seen/,
    );
    expect(failureMessage({ path: 'x', status: 'link_only' })).toMatch(
      /only appears inside a link address/,
    );
    expect(
      failureMessage({ path: 'x', status: 'not_editable', found: 'y.0.z' }),
    ).toContain('"y.0.z"');
    expect(failureMessage({ path: 'x', status: 'not_editable' })).toMatch(
      /no data-editable element/,
    );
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
