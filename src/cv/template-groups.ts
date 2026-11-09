import type { Prisma } from '@prisma/client';

/**
 * The groups of the template gallery are its styles: a group is a style id
 * (`modern`, `3d`, `black-and-white`), and a template is in every group of a
 * style it has. Besides them, `with-photo` and `without-photo` split the
 * public templates by photo spot, and `yours` and `everything` are filters
 * that are not styles.
 */
export const YOURS_GROUP = 'yours';
export const EVERYTHING_GROUP = 'everything';
export const WITH_PHOTO_GROUP = 'with-photo';
export const WITHOUT_PHOTO_GROUP = 'without-photo';

/** A style id is a seed key: lower-case words joined by dashes. */
const STYLE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STYLE_ID_MAX_LENGTH = 100;

/** True for a group the list takes: one of the four named ones, or a style id. */
export function isTemplateGroup(group: string): boolean {
  return (
    group === YOURS_GROUP ||
    group === EVERYTHING_GROUP ||
    group === WITH_PHOTO_GROUP ||
    group === WITHOUT_PHOTO_GROUP ||
    (group.length <= STYLE_ID_MAX_LENGTH && STYLE_ID.test(group))
  );
}

/**
 * The rows a group lists. A group lists public templates only: `yours` is
 * the caller's own, `everything` every public one, `with-photo` and
 * `without-photo` the public ones with or without a photo spot, any other
 * value the public ones with that style (a style no template has lists
 * nothing). No group is the caller's own and the public ones together.
 */
export function groupWhere(
  group: string | undefined,
  auth0UserId: string,
): Prisma.TemplateWhereInput {
  switch (group) {
    case undefined:
      return { OR: [{ auth0_user_id: auth0UserId }, { is_public: true }] };
    case YOURS_GROUP:
      return { auth0_user_id: auth0UserId };
    case EVERYTHING_GROUP:
      return { is_public: true };
    case WITH_PHOTO_GROUP:
      return { is_public: true, has_photo_spot: true };
    case WITHOUT_PHOTO_GROUP:
      return { is_public: true, has_photo_spot: false };
    default:
      return {
        is_public: true,
        styleRelations: { some: { style_id: group } },
      };
  }
}

/** The orders the gallery list takes (`sort`). The default is `newest`. */
export const TEMPLATE_SORTS = [
  'newest',
  'oldest',
  'name_asc',
  'name_desc',
] as const;
export type TemplateSort = (typeof TEMPLATE_SORTS)[number];

export function isTemplateSort(sort: string): sort is TemplateSort {
  return (TEMPLATE_SORTS as readonly string[]).includes(sort);
}

/** The order of a sort. The id breaks ties, so a page boundary never skips or repeats a row. */
export function templateOrderBy(
  sort: TemplateSort = 'newest',
): Prisma.TemplateOrderByWithRelationInput[] {
  switch (sort) {
    case 'oldest':
      return [{ created_at: 'asc' }, { id: 'asc' }];
    case 'name_asc':
      return [{ name: 'asc' }, { id: 'asc' }];
    case 'name_desc':
      return [{ name: 'desc' }, { id: 'asc' }];
    default:
      return [{ created_at: 'desc' }, { id: 'asc' }];
  }
}

/** Case-insensitive match on name, description and style names. */
export function searchWhere(q: string): Prisma.TemplateWhereInput {
  // Prisma passes `%` and `_` on as LIKE wildcards: they are text here
  const text = q.replace(/[\\%_]/g, (char) => `\\${char}`);
  const contains = { contains: text, mode: 'insensitive' as const };
  return {
    OR: [
      { name: contains },
      { description: contains },
      { styleRelations: { some: { style: { name: contains } } } },
    ],
  };
}
