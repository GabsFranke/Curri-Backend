import type { Prisma } from '@prisma/client';

/**
 * The groups of the template gallery. A template can be in several: a group
 * is the styles it lists (`styleIds`), or, for `photo`, a photo spot. Adding
 * a group is one line here.
 */
export interface TemplateGroup {
  id: string;
  label: string;
  /** The template is in the group when it has any of these styles. */
  styleIds?: readonly string[];
  /** The template is in the group when it has a photo spot. */
  photoSpot?: true;
}

export const TEMPLATE_GROUPS: readonly TemplateGroup[] = [
  { id: 'ats', label: 'ATS-friendly', styleIds: ['ats'] },
  { id: 'classic', label: 'Classic', styleIds: ['classic'] },
  { id: 'modern', label: 'Modern', styleIds: ['modern'] },
  { id: 'creative', label: 'Creative', styleIds: ['creative'] },
  { id: 'photo', label: 'With photo', photoSpot: true },
];

/** Filters of the list that are not groups: the caller's own, and every public one. */
export const YOURS_GROUP = 'yours';
export const EVERYTHING_GROUP = 'everything';

export function isKnownTemplateGroup(group: string): boolean {
  return (
    group === YOURS_GROUP ||
    group === EVERYTHING_GROUP ||
    TEMPLATE_GROUPS.some((g) => g.id === group)
  );
}

/** The ids of the groups a template is in, in the order of {@link TEMPLATE_GROUPS}. */
export function groupsOfTemplate(template: {
  styleIds: readonly string[];
  has_photo_spot: boolean;
}): string[] {
  return TEMPLATE_GROUPS.filter(
    (group) =>
      (group.photoSpot && template.has_photo_spot) ||
      group.styleIds?.some((styleId) => template.styleIds.includes(styleId)),
  ).map((group) => group.id);
}

/**
 * The rows a group lists. A group lists public templates only, `yours` the
 * caller's own, `everything` every public one. No group (or an unknown one)
 * is the caller's own and the public ones together.
 */
export function groupWhere(
  group: string | undefined,
  auth0UserId: string,
): Prisma.TemplateWhereInput {
  if (group === YOURS_GROUP) {
    return { auth0_user_id: auth0UserId };
  }
  if (group === EVERYTHING_GROUP) {
    return { is_public: true };
  }
  const known = TEMPLATE_GROUPS.find((g) => g.id === group);
  if (known?.photoSpot) {
    return { is_public: true, has_photo_spot: true };
  }
  if (known?.styleIds) {
    return {
      is_public: true,
      styleRelations: { some: { style_id: { in: [...known.styleIds] } } },
    };
  }
  return { OR: [{ auth0_user_id: auth0UserId }, { is_public: true }] };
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
