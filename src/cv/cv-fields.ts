import { z } from 'zod';
import { CvPreviewContentSchema } from '../agent/schemas/cv-preview-content.schema';

/**
 * The one list of CV fields. Everything here is derived from
 * CvPreviewContentSchema, so adding a field means editing that schema only.
 * Pure on purpose: no NestJS imports, computed once at module load.
 */

interface JsonSchemaNode {
  type?: string;
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
  anyOf?: JsonSchemaNode[];
}

/** Optional and nullable fields come out as anyOf [x, null]; take x. */
function unwrap(node: JsonSchemaNode): JsonSchemaNode {
  const nonNull = node.anyOf?.filter((n) => n.type !== 'null');
  return nonNull?.length === 1 ? unwrap(nonNull[0]) : node;
}

/** Every path to a primitive value; `*` stands for a list index. */
function collectPaths(node: JsonSchemaNode, prefix: string, out: string[]) {
  const schema = unwrap(node);
  if (schema.properties) {
    for (const [key, child] of Object.entries(schema.properties)) {
      collectPaths(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else if (schema.type === 'array' && schema.items) {
    collectPaths(schema.items, `${prefix}.*`, out);
  } else {
    out.push(prefix);
  }
}

const root = unwrap(z.toJSONSchema(CvPreviewContentSchema) as JsonSchemaNode);

/** Every path a section may bind, section titles included. */
export const CV_FIELD_PATHS: readonly string[] = (() => {
  const paths: string[] = [];
  collectPaths(root, '', paths);
  return paths;
})();

/** The section keys in the order of the default outline. */
export const CV_SECTION_KEYS: readonly string[] = Object.keys(
  root.properties ?? {},
).filter((key) => key !== 'section_metadata');

/** 'array' for a list of items, 'singleton' for a single block. */
export const CV_SECTION_KINDS: Readonly<Record<string, 'array' | 'singleton'>> =
  Object.fromEntries(
    CV_SECTION_KEYS.map((key) => [
      key,
      unwrap(root.properties![key]).type === 'array' ? 'array' : 'singleton',
    ]),
  );

export const CV_ARRAY_SECTION_KEYS: readonly string[] = CV_SECTION_KEYS.filter(
  (key) => CV_SECTION_KINDS[key] === 'array',
);

export const CV_SINGLETON_SECTION_KEYS: readonly string[] =
  CV_SECTION_KEYS.filter((key) => CV_SECTION_KINDS[key] === 'singleton');

/**
 * The fields a template should show: no section titles and no item ids,
 * which the editor keeps to itself.
 */
export const CV_LEAF_FIELDS: readonly string[] = CV_FIELD_PATHS.filter(
  (path) => !path.startsWith('section_metadata.') && !path.endsWith('.*.id'),
);

/**
 * The photo field. The app fills it at render from the user's upload; it is
 * not in the schema so CV-writing tools never see it, and not in
 * CV_LEAF_FIELDS because a template may have no photo spot.
 */
export const CV_PHOTO_FIELD = 'about_me.photo';
