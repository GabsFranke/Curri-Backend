import { z } from 'zod';

// Type guards to inspect Zod schema types
function isZodObject(
  schema: z.ZodTypeAny,
): schema is z.ZodObject<Record<string, z.ZodTypeAny>> {
  return schema instanceof z.ZodObject;
}

function isZodArray(schema: z.ZodTypeAny): schema is z.ZodArray<z.ZodTypeAny> {
  return schema instanceof z.ZodArray;
}

function isOptional(
  schema: z.ZodTypeAny,
): schema is z.ZodOptional<z.ZodTypeAny> {
  return schema instanceof z.ZodOptional;
}

function isNullable(
  schema: z.ZodTypeAny,
): schema is z.ZodNullable<z.ZodTypeAny> {
  return schema instanceof z.ZodNullable;
}

/**
 * Recursively traverses a Zod schema and extracts all possible data paths.
 *
 * @param schema The Zod schema to traverse
 * @param path The current path prefix
 * @returns A flat array of all possible data paths
 */
function zodSchemaToPathsRecursive(schema: z.ZodTypeAny, path = ''): string[] {
  const paths: string[] = [];

  // Unwrap optional and nullable wrappers
  let underlyingSchema = schema;
  while (isOptional(underlyingSchema) || isNullable(underlyingSchema)) {
    underlyingSchema = underlyingSchema.unwrap();
  }

  if (isZodObject(underlyingSchema)) {
    const shape = underlyingSchema.shape;
    for (const key in shape) {
      const newPath = path ? `${path}.${key}` : key;
      paths.push(...zodSchemaToPathsRecursive(shape[key], newPath));
    }
  } else if (isZodArray(underlyingSchema)) {
    const newPath = `${path}.*`; // Use '*' as a wildcard for array indices
    paths.push(...zodSchemaToPathsRecursive(underlyingSchema.element, newPath));
  } else {
    // This is a primitive type, so it's a valid path
    paths.push(path);
  }

  return paths;
}

/**
 * Traverses a Zod schema and extracts a flat list of all possible data paths.
 * This is used to validate that all data fields in a template are editable.
 *
 * @param schema The Zod schema to traverse
 * @returns A flat array of all possible data paths
 */
export function zodSchemaToPaths(schema: z.ZodTypeAny): string[] {
  return zodSchemaToPathsRecursive(schema);
}
