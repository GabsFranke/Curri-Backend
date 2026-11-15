import { Prisma } from '@prisma/client';
import {
  planStyles,
  planTemplate,
  sameValue,
  seedStyles,
  seedTemplates,
  summarize,
  type ExistingStyle,
  type ExistingTemplate,
  type SeedDb,
  type SeedLog,
  type StyleSeed,
  type TemplateSeed,
} from '../../../prisma/seed-plan';

const seed: TemplateSeed = {
  seed_key: 'facet',
  name: 'Facet',
  description: 'A teal band',
  layout_html: '<div>\n  {{name}}\n</div>',
  sections: { summary: '<p>a</p>', skills: '<p>b</p>' },
  global_css: 'body {\n  color: red;\n}',
  section_css: { summary: '.a {\n}', skills: '.b {\n}' },
  style_variables: {
    colors: { primary: '#000', accent: '#fff' },
    list: [1, 2],
  },
  has_photo_spot: false,
  is_public: true,
  styleIds: ['modern', 'bold'],
};

/** The row the database holds for a seed, as jsonb would return it. */
const rowOf = (over: Partial<ExistingTemplate> = {}): ExistingTemplate => ({
  id: 't1',
  seed_key: 'facet',
  name: seed.name,
  description: seed.description,
  layout_html: seed.layout_html,
  sections: { skills: '<p>b</p>', summary: '<p>a</p>' },
  global_css: seed.global_css,
  section_css: { skills: '.b {\n}', summary: '.a {\n}' },
  style_variables: {
    list: [1, 2],
    colors: { accent: '#fff', primary: '#000' },
  },
  has_photo_spot: false,
  is_public: true,
  styleRelations: [{ style_id: 'modern' }, { style_id: 'bold' }],
  ...over,
});

const known = new Set(['modern', 'bold', 'classic']);

describe('sameValue', () => {
  it('ignores object key order, nested too', () => {
    expect(
      sameValue({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }),
    ).toBe(true);
  });

  it('counts array order', () => {
    expect(sameValue({ list: [1, 2] }, { list: [2, 1] })).toBe(false);
  });

  it('ignores CRLF against LF, in nested text too', () => {
    expect(sameValue('a\r\nb', 'a\nb')).toBe(true);
    expect(sameValue({ x: 'a\r\nb' }, { x: 'a\nb' })).toBe(true);
    expect(sameValue('a\nb', 'a\nc')).toBe(false);
  });

  it('tells null from text', () => {
    expect(sameValue(null, '')).toBe(false);
  });
});

describe('planStyles', () => {
  const style = (key: string, over: Partial<StyleSeed> = {}): StyleSeed => ({
    key,
    name: key.toUpperCase(),
    description: `About ${key}`,
    sort_order: 10,
    ...over,
  });
  const row = (
    key: string,
    over: Partial<ExistingStyle> = {},
  ): ExistingStyle => ({
    id: key,
    name: key.toUpperCase(),
    description: `About ${key}`,
    sort_order: 10,
    ...over,
  });

  it('creates the missing, updates the differing and leaves the rest', () => {
    const plan = planStyles(
      [
        style('same'),
        style('renamed', { name: 'New' }),
        style('described', { description: 'New text' }),
        style('moved', { sort_order: 20 }),
        style('fresh'),
      ],
      [
        row('same'),
        row('renamed'),
        row('described'),
        row('moved'),
        row('extra'),
      ],
    );

    expect(plan.create.map((s) => s.key)).toEqual(['fresh']);
    expect(plan.update.map((s) => s.key)).toEqual([
      'renamed',
      'described',
      'moved',
    ]);
    expect(plan.unchanged).toBe(1);
  });

  it('treats a description that differs only in line endings as unchanged', () => {
    const plan = planStyles(
      [style('a', { description: 'x\r\ny' })],
      [row('a', { description: 'x\ny' })],
    );
    expect(plan.unchanged).toBe(1);
  });
});

describe('planTemplate', () => {
  it('creates a seed that has no row, with its valid styles to relate', () => {
    const plan = planTemplate(
      { ...seed, styleIds: ['modern', 'nope'] },
      undefined,
      known,
    );

    expect(plan.action).toBe('create');
    expect(plan.create).toMatchObject({ seed_key: 'facet', name: 'Facet' });
    expect(plan.create).not.toHaveProperty('styleIds');
    expect(plan.create).toMatchObject({ scene_js: null });
    expect(plan.missingStyleIds).toEqual(['modern']);
    expect(plan.unknownStyleIds).toEqual(['nope']);
  });

  it('leaves an identical seed alone, though the row has other key order and LF', () => {
    const crlf: TemplateSeed = {
      ...seed,
      layout_html: seed.layout_html.replace(/\n/g, '\r\n'),
      global_css: seed.global_css.replace(/\n/g, '\r\n'),
      sections: { summary: '<p>a</p>', skills: '<p>b</p>' },
      section_css: { skills: '.b {\r\n}', summary: '.a {\r\n}' },
    };
    const plan = planTemplate(crlf, rowOf(), known);

    expect(plan.action).toBe('unchanged');
    expect(plan.update).toBeUndefined();
    expect(plan.designChanged).toBe(false);
  });

  it.each([
    ['layout', { layout_html: '<div>changed</div>' }, 'layout_html'],
    ['global css', { global_css: 'body { color: blue; }' }, 'global_css'],
    [
      'a section',
      { sections: { summary: '<p>new</p>', skills: '<p>b</p>' } },
      'sections',
    ],
    [
      'a section css',
      { section_css: { summary: '.z {}', skills: '.b {\n}' } },
      'section_css',
    ],
    [
      'a variable',
      {
        style_variables: {
          colors: { primary: '#111', accent: '#fff' },
          list: [1, 2],
        },
      },
      'style_variables',
    ],
    [
      'a variable list order',
      {
        style_variables: {
          colors: { primary: '#000', accent: '#fff' },
          list: [2, 1],
        },
      },
      'style_variables',
    ],
    ['a scene file', { scene_js: 'export default {};' }, 'scene_js'],
  ])(
    'treats %s as a design change that empties the images and the check',
    (_n, over, field) => {
      const plan = planTemplate({ ...seed, ...over }, rowOf(), known);

      expect(plan.action).toBe('update');
      expect(plan.designChanged).toBe(true);
      expect(plan.changed).toEqual([field]);
      expect(plan.update).toMatchObject({
        [field]: (over as Record<string, unknown>)[field],
        preview_pages: Prisma.DbNull,
        check_report: Prisma.DbNull,
        checked_at: null,
      });
    },
  );

  describe('translations', () => {
    const descriptions = { es: 'Un acento verde' };
    const personas = { es: { persona: 'maya-chen' } } as never;

    it('are written on create, null as DB null', () => {
      const created = planTemplate(
        {
          ...seed,
          description_translations: descriptions,
          sample_persona_translations: personas,
        },
        undefined,
        known,
      );
      expect(created.create).toMatchObject({
        description_translations: descriptions,
        sample_persona_translations: personas,
      });

      expect(planTemplate(seed, undefined, known).create).toMatchObject({
        description_translations: Prisma.DbNull,
        sample_persona_translations: Prisma.DbNull,
      });
    });

    it('treat a changed description as an other change: no new images, no emptied ones', () => {
      const plan = planTemplate(
        { ...seed, description_translations: descriptions },
        rowOf(),
        known,
      );

      expect(plan.action).toBe('update');
      expect(plan.designChanged).toBe(false);
      expect(plan.changed).toEqual(['description_translations']);
      expect(plan.update).toEqual({ description_translations: descriptions });
    });

    it('treat a changed persona translation as a reason to redraw the other locales only', () => {
      const plan = planTemplate(
        { ...seed, sample_persona_translations: personas },
        rowOf(),
        known,
      );

      expect(plan.designChanged).toBe(false);
      expect(plan.changed).toEqual(['sample_persona_translations']);
      expect(plan.update).toEqual({
        sample_persona_translations: personas,
        localized_previews: Prisma.DbNull,
      });
    });

    it('empty the other locales images with a design change too', () => {
      const plan = planTemplate(
        { ...seed, global_css: 'body { color: blue; }' },
        rowOf(),
        known,
      );

      expect(plan.update).toMatchObject({
        preview_pages: Prisma.DbNull,
        localized_previews: Prisma.DbNull,
      });
    });

    it('are unchanged when the row holds the same, however jsonb orders the keys', () => {
      const plan = planTemplate(
        {
          ...seed,
          description_translations: { es: 'a', fr: 'b' },
          sample_persona_translations: personas,
        },
        rowOf({
          description_translations: { fr: 'b', es: 'a' },
          sample_persona_translations: personas,
        }),
        known,
      );

      expect(plan.action).toBe('unchanged');
    });

    it('are removed by writing DB null when the seed no longer has them', () => {
      const plan = planTemplate(
        seed,
        rowOf({ description_translations: descriptions }),
        known,
      );

      expect(plan.update).toEqual({ description_translations: Prisma.DbNull });
    });
  });

  describe('sample_persona', () => {
    const persona = { persona: 'maya-chen' };

    it('is written on create, and a seed without one writes DB null', () => {
      expect(
        planTemplate({ ...seed, sample_persona: persona }, undefined, known)
          .create,
      ).toMatchObject({ sample_persona: persona });
      expect(planTemplate(seed, undefined, known).create).toMatchObject({
        sample_persona: Prisma.DbNull,
      });
    });

    it('leaves an unchanged persona alone, whatever its key order', () => {
      const plan = planTemplate(
        { ...seed, sample_persona: persona },
        rowOf({ sample_persona: { persona: 'maya-chen' } }),
        known,
      );
      expect(plan.action).toBe('unchanged');
    });

    it.each([
      ['a new persona', persona, null],
      ['another persona', { persona: 'kenji-watanabe' }, persona],
    ])(
      'treats %s as a design change that empties the images and the check',
      (_n, wanted, held) => {
        const plan = planTemplate(
          { ...seed, sample_persona: wanted },
          rowOf({ sample_persona: held }),
          known,
        );
        expect(plan.designChanged).toBe(true);
        expect(plan.changed).toEqual(['sample_persona']);
        expect(plan.update).toMatchObject({
          sample_persona: wanted,
          preview_pages: Prisma.DbNull,
          check_report: Prisma.DbNull,
          checked_at: null,
        });
      },
    );

    it('removes a persona the seed no longer has by writing DB null', () => {
      const plan = planTemplate(
        seed,
        rowOf({ sample_persona: persona }),
        known,
      );
      expect(plan.designChanged).toBe(true);
      expect(plan.update).toMatchObject({ sample_persona: Prisma.DbNull });
    });
  });

  it('treats a name or description change as a change, not a design change', () => {
    const plan = planTemplate(
      { ...seed, name: 'Facet 2', description: 'New words', is_public: false },
      rowOf(),
      known,
    );

    expect(plan.action).toBe('update');
    expect(plan.designChanged).toBe(false);
    expect(plan.update).toEqual({
      name: 'Facet 2',
      description: 'New words',
      is_public: false,
    });
  });

  it('adds only the missing relations and reports an unknown style', () => {
    const plan = planTemplate(
      { ...seed, styleIds: ['modern', 'classic', 'ghost', 'classic'] },
      rowOf({ styleRelations: [{ style_id: 'modern' }, { style_id: 'bold' }] }),
      known,
    );

    expect(plan.action).toBe('update');
    expect(plan.update).toBeUndefined();
    expect(plan.missingStyleIds).toEqual(['classic']);
    expect(plan.unknownStyleIds).toEqual(['ghost']);
  });
});

describe('summarize', () => {
  it('names only the non-zero counts', () => {
    expect(
      summarize('Styles', {
        created: 0,
        updated: 0,
        unchanged: 101,
        failed: 0,
      }),
    ).toBe('Styles: 101 unchanged.');
    expect(
      summarize('Templates', {
        created: 1,
        updated: 0,
        unchanged: 12,
        failed: 2,
      }),
    ).toBe('Templates: 1 created, 12 unchanged, 2 failed.');
  });
});

describe('the seed against a fake database', () => {
  const log: SeedLog = { info: jest.fn(), error: jest.fn() };
  const styleFindMany = jest.fn();
  const styleCreate = jest.fn();
  const styleUpdate = jest.fn();
  const templateFindMany = jest.fn();
  const templateCreate = jest.fn();
  const templateUpdate = jest.fn();
  const relationCreateMany = jest.fn();
  const db = {
    templateStyle: {
      findMany: styleFindMany,
      create: styleCreate,
      update: styleUpdate,
    },
    template: {
      findMany: templateFindMany,
      create: templateCreate,
      update: templateUpdate,
    },
    templateStyleRelation: { createMany: relationCreateMany },
  } as unknown as SeedDb;

  const writes = [
    styleCreate,
    styleUpdate,
    templateCreate,
    templateUpdate,
    relationCreateMany,
  ];

  beforeEach(() => {
    for (const fn of [styleFindMany, templateFindMany, ...writes])
      fn.mockReset();
    templateCreate.mockResolvedValue({ id: 'new-id' });
  });

  it('makes no write call when nothing changed', async () => {
    const styleSeeds: StyleSeed[] = [
      { key: 'modern', name: 'Modern', description: 'm', sort_order: 1 },
    ];
    styleFindMany.mockResolvedValue([
      { id: 'modern', name: 'Modern', description: 'm', sort_order: 1 },
    ]);
    templateFindMany.mockResolvedValue([rowOf()]);

    const styles = await seedStyles(db, styleSeeds, log);
    const templates = await seedTemplates(db, [seed], styles.knownIds, log);

    expect(styles).toMatchObject({
      created: 0,
      updated: 0,
      unchanged: 1,
      failed: 0,
    });
    expect(templates).toMatchObject({
      created: 0,
      updated: 0,
      unchanged: 1,
      failed: 0,
    });
    for (const write of writes) expect(write).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();
  });

  it('reads the styles and the templates once each', async () => {
    styleFindMany.mockResolvedValue([]);
    templateFindMany.mockResolvedValue([
      rowOf(),
      rowOf({ id: 't2', seed_key: 'other' }),
    ]);

    await seedStyles(db, [], log);
    await seedTemplates(db, [seed, { ...seed, seed_key: 'other' }], known, log);

    expect(styleFindMany).toHaveBeenCalledTimes(1);
    expect(templateFindMany).toHaveBeenCalledTimes(1);
  });

  it('on a design change sets preview_pages to DbNull and clears the check', async () => {
    templateFindMany.mockResolvedValue([rowOf()]);

    const result = await seedTemplates(
      db,
      [{ ...seed, global_css: 'body { color: blue; }' }],
      known,
      log,
    );

    expect(result).toMatchObject({ updated: 1, designChanged: 1 });
    expect(templateUpdate).toHaveBeenCalledTimes(1);
    expect(templateUpdate).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: {
        global_css: 'body { color: blue; }',
        preview_pages: Prisma.DbNull,
        check_report: Prisma.DbNull,
        checked_at: null,
        localized_previews: Prisma.DbNull,
      },
    });
    expect(relationCreateMany).not.toHaveBeenCalled();
  });

  it('on a name change writes the name only', async () => {
    templateFindMany.mockResolvedValue([rowOf()]);

    const result = await seedTemplates(
      db,
      [{ ...seed, name: 'Renamed' }],
      known,
      log,
    );

    expect(result).toMatchObject({ updated: 1, designChanged: 0 });
    expect(templateUpdate).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { name: 'Renamed' },
    });
  });

  it('creates a new seed and relates its styles to the new id', async () => {
    templateFindMany.mockResolvedValue([]);

    const result = await seedTemplates(db, [seed], known, log);

    expect(result).toMatchObject({ created: 1 });
    expect(templateCreate).toHaveBeenCalledTimes(1);
    expect(templateCreate.mock.calls[0][0].data).toMatchObject({
      seed_key: 'facet',
      name: 'Facet',
    });
    expect(relationCreateMany).toHaveBeenCalledWith({
      data: [
        { template_id: 'new-id', style_id: 'modern' },
        { template_id: 'new-id', style_id: 'bold' },
      ],
      skipDuplicates: true,
    });
  });

  it('adds a missing relation, rewrites no existing one and not the template', async () => {
    templateFindMany.mockResolvedValue([
      rowOf({ styleRelations: [{ style_id: 'modern' }] }),
    ]);

    const result = await seedTemplates(db, [seed], known, log);

    expect(result).toMatchObject({ updated: 1, designChanged: 0 });
    expect(relationCreateMany).toHaveBeenCalledWith({
      data: [{ template_id: 't1', style_id: 'bold' }],
      skipDuplicates: true,
    });
    expect(templateUpdate).not.toHaveBeenCalled();
  });

  it('logs an unknown style, still seeds the template and carries on after a failure', async () => {
    templateFindMany.mockResolvedValue([]);
    templateCreate
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ id: 'ok-id' });

    const result = await seedTemplates(
      db,
      [
        { ...seed, seed_key: 'bad' },
        { ...seed, seed_key: 'good', styleIds: ['modern', 'ghost'] },
      ],
      known,
      log,
    );

    expect(result).toMatchObject({ created: 1, failed: 1 });
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('"ghost"'));
    expect(relationCreateMany).toHaveBeenCalledWith({
      data: [{ template_id: 'ok-id', style_id: 'modern' }],
      skipDuplicates: true,
    });
  });

  it('creates and updates styles, and knows every style that exists afterwards', async () => {
    styleFindMany.mockResolvedValue([
      { id: 'old', name: 'Old', description: 'o', sort_order: 1 },
      { id: 'kept', name: 'Kept', description: 'k', sort_order: 2 },
    ]);

    const result = await seedStyles(
      db,
      [
        { key: 'old', name: 'Older', description: 'o', sort_order: 1 },
        { key: 'kept', name: 'Kept', description: 'k', sort_order: 2 },
        { key: 'fresh', name: 'Fresh', description: 'f', sort_order: 3 },
      ],
      log,
    );

    expect(result).toMatchObject({ created: 1, updated: 1, unchanged: 1 });
    expect([...result.knownIds].sort()).toEqual(['fresh', 'kept', 'old']);
    expect(styleUpdate).toHaveBeenCalledWith({
      where: { id: 'old' },
      data: { name: 'Older', description: 'o', sort_order: 1 },
    });
    expect(styleCreate).toHaveBeenCalledWith({
      data: { id: 'fresh', name: 'Fresh', description: 'f', sort_order: 3 },
    });
  });
});
