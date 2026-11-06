import {
  EVERYTHING_GROUP,
  TEMPLATE_GROUPS,
  YOURS_GROUP,
  groupWhere,
  groupsOfTemplate,
  isKnownTemplateGroup,
  isTemplateSort,
  searchWhere,
  templateOrderBy,
} from './template-groups';

describe('template groups', () => {
  it('lists ats, classic, modern, creative and photo, in that order', () => {
    expect(TEMPLATE_GROUPS.map((g) => g.id)).toEqual([
      'ats',
      'classic',
      'modern',
      'creative',
      'photo',
    ]);
    expect(TEMPLATE_GROUPS.every((g) => g.label.length > 0)).toBe(true);
  });

  describe('groupsOfTemplate', () => {
    it('is every group a template has a style or a photo spot for', () => {
      expect(
        groupsOfTemplate({
          styleIds: ['clean', 'modern', 'ats'],
          has_photo_spot: false,
        }),
      ).toEqual(['ats', 'modern']);
      expect(
        groupsOfTemplate({ styleIds: ['geometric'], has_photo_spot: true }),
      ).toEqual(['photo']);
      expect(
        groupsOfTemplate({ styleIds: ['creative'], has_photo_spot: true }),
      ).toEqual(['creative', 'photo']);
    });

    it('is none for a template with no style and no photo spot', () => {
      expect(
        groupsOfTemplate({ styleIds: ['simple'], has_photo_spot: false }),
      ).toEqual([]);
      expect(groupsOfTemplate({ styleIds: [], has_photo_spot: false })).toEqual(
        [],
      );
    });
  });

  describe('groupWhere', () => {
    it('lists public templates only for a style group', () => {
      expect(groupWhere('ats', 'u1')).toEqual({
        is_public: true,
        styleRelations: { some: { style_id: { in: ['ats'] } } },
      });
    });

    it('lists public templates with a photo spot for photo', () => {
      expect(groupWhere('photo', 'u1')).toEqual({
        is_public: true,
        has_photo_spot: true,
      });
    });

    it('lists the own templates for yours and every public one for everything', () => {
      expect(groupWhere(YOURS_GROUP, 'u1')).toEqual({ auth0_user_id: 'u1' });
      expect(groupWhere(EVERYTHING_GROUP, 'u1')).toEqual({ is_public: true });
    });

    it('is the own and the public templates without a group', () => {
      expect(groupWhere(undefined, 'u1')).toEqual({
        OR: [{ auth0_user_id: 'u1' }, { is_public: true }],
      });
    });
  });

  it('searches name, description and style names, ignoring case', () => {
    expect(searchWhere('mod')).toEqual({
      OR: [
        { name: { contains: 'mod', mode: 'insensitive' } },
        { description: { contains: 'mod', mode: 'insensitive' } },
        {
          styleRelations: {
            some: { style: { name: { contains: 'mod', mode: 'insensitive' } } },
          },
        },
      ],
    });
  });

  it('escapes the LIKE wildcards of a search', () => {
    const contains = (
      searchWhere('50%_a\\b').OR as Array<{ name?: { contains: string } }>
    )[0].name?.contains;
    expect(contains).toBe('50\\%\\_a\\\\b');
  });

  it('knows the groups, yours and everything', () => {
    for (const id of ['ats', 'photo', 'yours', 'everything']) {
      expect(isKnownTemplateGroup(id)).toBe(true);
    }
    expect(isKnownTemplateGroup('nope')).toBe(false);
    expect(isKnownTemplateGroup('')).toBe(false);
  });

  describe('sorts', () => {
    it('knows newest, oldest, name_asc and name_desc, and nothing else', () => {
      for (const sort of ['newest', 'oldest', 'name_asc', 'name_desc']) {
        expect(isTemplateSort(sort)).toBe(true);
      }
      expect(isTemplateSort('random')).toBe(false);
      expect(isTemplateSort('')).toBe(false);
    });

    it('orders newest first by default and always breaks ties by id', () => {
      expect(templateOrderBy()).toEqual([
        { created_at: 'desc' },
        { id: 'asc' },
      ]);
      expect(templateOrderBy('oldest')).toEqual([
        { created_at: 'asc' },
        { id: 'asc' },
      ]);
      expect(templateOrderBy('name_asc')).toEqual([
        { name: 'asc' },
        { id: 'asc' },
      ]);
      expect(templateOrderBy('name_desc')).toEqual([
        { name: 'desc' },
        { id: 'asc' },
      ]);
    });
  });
});
