import {
  EVERYTHING_GROUP,
  WITHOUT_PHOTO_GROUP,
  WITH_PHOTO_GROUP,
  YOURS_GROUP,
  groupWhere,
  isTemplateGroup,
  isTemplateSort,
  searchWhere,
  templateOrderBy,
} from './template-groups';

describe('template groups', () => {
  describe('groupWhere', () => {
    it('lists public templates with that style for a style id', () => {
      expect(groupWhere('ats', 'u1')).toEqual({
        is_public: true,
        styleRelations: { some: { style_id: 'ats' } },
      });
      expect(groupWhere('black-and-white', 'u1')).toEqual({
        is_public: true,
        styleRelations: { some: { style_id: 'black-and-white' } },
      });
    });

    it('lists public templates with a photo spot for with-photo', () => {
      expect(groupWhere(WITH_PHOTO_GROUP, 'u1')).toEqual({
        is_public: true,
        has_photo_spot: true,
      });
    });

    it('lists public templates without a photo spot for without-photo', () => {
      expect(groupWhere(WITHOUT_PHOTO_GROUP, 'u1')).toEqual({
        is_public: true,
        has_photo_spot: false,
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

  describe('isTemplateGroup', () => {
    it('knows yours, everything, with-photo and without-photo', () => {
      for (const id of [
        YOURS_GROUP,
        EVERYTHING_GROUP,
        WITH_PHOTO_GROUP,
        WITHOUT_PHOTO_GROUP,
      ]) {
        expect(isTemplateGroup(id)).toBe(true);
      }
    });

    it('knows a style id, whether or not a template has it', () => {
      for (const id of ['modern', '3d', 'black-and-white', 'art-deco']) {
        expect(isTemplateGroup(id)).toBe(true);
      }
    });

    it('refuses what is no style id', () => {
      for (const id of [
        '',
        'Bad Group!',
        'Modern',
        'two words',
        '-lead',
        'trail-',
        'dou--ble',
        'under_score',
        'a'.repeat(101),
      ]) {
        expect(isTemplateGroup(id)).toBe(false);
      }
      expect(isTemplateGroup('a'.repeat(100))).toBe(true);
    });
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
