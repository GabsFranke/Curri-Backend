import { z } from 'zod';

// Helper function to determine if a Zod type is optional
function isOptional(schema: z.ZodTypeAny): boolean {
  return schema instanceof z.ZodOptional || schema.isOptional();
}

// Type guard to check if a schema is a ZodObject
function isZodObject(
  schema: z.ZodTypeAny,
): schema is z.ZodObject<z.ZodRawShape> {
  return schema instanceof z.ZodObject;
}

// Type guard to check if a schema is a ZodArray
function isZodArray(schema: z.ZodTypeAny): schema is z.ZodArray<z.ZodTypeAny> {
  return schema instanceof z.ZodArray;
}

// Type guard to check if a schema is a ZodEnum
function isZodEnum(
  schema: z.ZodTypeAny,
): schema is z.ZodEnum<[string, ...string[]]> {
  return schema instanceof z.ZodEnum;
}

// Type guard to check if a schema is a ZodUnion
function isZodUnion(
  schema: z.ZodTypeAny,
): schema is z.ZodUnion<[z.ZodTypeAny, ...z.ZodTypeAny[]]> {
  return schema instanceof z.ZodUnion;
}

// Main function to convert a Zod schema to a TypeScript-like string
export function zodSchemaToString(schema: z.ZodTypeAny, indent = 0): string {
  const result = zodSchemaToStringRecursive(schema, indent);
  // Escape curly braces for LangChain templates
  return result.replace(/{/g, '{{').replace(/}/g, '}}');
}

function zodSchemaToStringRecursive(schema: z.ZodTypeAny, indent = 0): string {
  const currentIndent = ' '.repeat(indent);
  const nextIndent = ' '.repeat(indent + 2);

  if (isZodObject(schema)) {
    const shape = schema.shape;
    const entries = Object.entries(shape)
      .map(([key, value]) => {
        if (!value) return ''; // Should not happen in a valid schema
        const optionalMarker = isOptional(value) ? '?' : '';
        // If the value is optional, get the underlying type
        const underlyingType = isOptional(value)
          ? (value as z.ZodOptional<z.ZodTypeAny>).unwrap()
          : value;
        return `${nextIndent}${key}${optionalMarker}: ${zodSchemaToStringRecursive(
          underlyingType,
          indent + 2,
        )}`;
      })
      .join(',\n');
    return `{\n${entries}\n${currentIndent}}`;
  }

  if (isZodArray(schema)) {
    const elementType = schema.element;
    return `Array<${zodSchemaToStringRecursive(elementType, indent)}>`;
  }

  if (isZodEnum(schema)) {
    return schema.options.map((v: string) => `"${v}"`).join(' | ');
  }

  if (isZodUnion(schema)) {
    return schema.options
      .map((opt) => zodSchemaToStringRecursive(opt, indent))
      .join(' | ');
  }

  if (schema instanceof z.ZodString) {
    return 'string';
  }

  if (schema instanceof z.ZodNumber) {
    return 'number';
  }

  if (schema instanceof z.ZodBoolean) {
    return 'boolean';
  }

  if (schema instanceof z.ZodDate) {
    return 'Date';
  }

  if (schema instanceof z.ZodNull) {
    return 'null';
  }

  if (schema instanceof z.ZodAny) {
    return 'any';
  }

  // Fallback for other types
  if (schema.constructor.name.startsWith('Zod')) {
    return schema.constructor.name.replace('Zod', '').toLowerCase();
  }

  return 'unknown';
}
