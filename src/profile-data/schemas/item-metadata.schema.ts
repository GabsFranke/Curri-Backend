import { z } from 'zod';
import { SectionType } from '@prisma/client';

/**
 * Typed shape of a profile item's `metadata` (inside ProfileItemVersion.data).
 *
 * Known keys are typed. Any other key passes through unchanged, so facts
 * written before these schemas existed (team_size, gpa, languages in any of
 * its stored shapes, and so on) keep validating. `languages` stays free-form
 * as it was before.
 */

export const METADATA_LIMITS = {
  evidenceSkills: 20,
  skillLength: 80,
  metricLength: 80,
  details: 20,
  detailKeyLength: 50,
  detailValueLength: 200,
} as const;

/** The skills one highlight shows and the number it proves. */
export const highlightEvidenceSchema = z.object({
  highlight: z
    .number()
    .int()
    .min(0)
    .describe("0-based index into the item's highlights array."),
  skills: z
    .array(z.string().trim().min(1).max(METADATA_LIMITS.skillLength))
    .max(METADATA_LIMITS.evidenceSkills)
    .describe(
      'Skills this highlight demonstrates, e.g. ["Kubernetes", "Team leadership"]. Can be empty.',
    ),
  metric: z
    .string()
    .trim()
    .min(1)
    .max(METADATA_LIMITS.metricLength)
    .optional()
    .describe(
      'The number this highlight proves, e.g. "40% faster deploys". Only when the highlight contains a number.',
    ),
});

export const itemMetadataSchema = z
  .object({
    technologies: z
      .array(z.string())
      .optional()
      .describe('Tools, languages and platforms used, e.g. ["Python", "AWS"].'),
    skills: z
      .array(z.string())
      .optional()
      .describe('Skills shown, e.g. ["Leadership", "System design"].'),
    evidence: z
      .array(highlightEvidenceSchema)
      .optional()
      .describe(
        'One entry per highlight that shows skills or proves a number, pointing at the highlight by index.',
      ),
  })
  .passthrough();

/**
 * itemMetadataSchema as a required field of a tool schema. Wrapped in z.lazy
 * because langchain forces a required z.object field to additionalProperties:
 * false when it binds the tool, which tells the model extra metadata keys are
 * not allowed. A lazy field keeps the passthrough, so the JSON schema allows them.
 */
export const itemMetadataToolField = z.lazy(() => itemMetadataSchema);

/** One row of the About Me Details list, e.g. Work authorization: EU citizen. */
export const profileDetailSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(METADATA_LIMITS.detailKeyLength)
    .describe('Label, e.g. "Work authorization" or "Notice period".'),
  value: z
    .string()
    .trim()
    .min(1)
    .max(METADATA_LIMITS.detailValueLength)
    .describe('Value, e.g. "EU citizen" or "30 days".'),
});

export const aboutMeMetadataSchema = itemMetadataSchema.extend({
  details: z
    .array(profileDetailSchema)
    .max(METADATA_LIMITS.details)
    .optional()
    .describe(
      'Short key/value facts about the person, e.g. work authorization or notice period.',
    ),
});

export type HighlightEvidence = z.infer<typeof highlightEvidenceSchema>;
export type ProfileDetail = z.infer<typeof profileDetailSchema>;
export type ItemMetadata = z.infer<typeof itemMetadataSchema>;
export type AboutMeMetadata = z.infer<typeof aboutMeMetadataSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Drops case-insensitive repeats of string entries, keeping the first spelling. */
function dedupeStrings(values: unknown[]): unknown[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (typeof value !== 'string') {
      return true;
    }
    const key = value.trim().toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * Coerces a legacy `skills` / `technologies` value to a string list:
 * a string becomes one entry (or several, split on commas), a number
 * becomes its string, an array keeps its non-empty trimmed strings and
 * stringified numbers, and an object or array of objects (for example
 * `{ languages: ["Go"], cloud: ["AWS"] }`) is flattened to the strings it
 * holds, nested arrays included. Anything else returns undefined (the key
 * is dropped).
 */
function coerceStringList(value: unknown): string[] | undefined {
  const collect = (entry: unknown): string[] => {
    if (typeof entry === 'string') {
      return [entry.trim()];
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      return [String(entry)];
    }
    if (Array.isArray(entry)) {
      return entry.flatMap(collect);
    }
    if (isRecord(entry)) {
      return Object.values(entry).flatMap(collect);
    }
    return [];
  };

  if (typeof value === 'string') {
    return value
      .split(',')
      .map((part) => part.trim())
      .filter((entry) => entry.length > 0);
  }
  if (typeof value === 'number' || Array.isArray(value) || isRecord(value)) {
    return collect(value).filter((entry) => entry.length > 0);
  }
  return undefined;
}

/** Whether an evidence entry points at a highlight outside `highlightCount`. */
function pointsOutside(entry: unknown, highlightCount: number): boolean {
  return (
    isRecord(entry) &&
    typeof entry.highlight === 'number' &&
    (entry.highlight < 0 || entry.highlight >= highlightCount)
  );
}

/**
 * A short note for a tool result when some of the evidence an agent sent
 * points outside the item's highlights (those entries are dropped on save),
 * so the model can fix the indexes. Empty when nothing is out of range.
 */
export function droppedEvidenceNote(
  evidence: unknown,
  highlightCount: number,
): string {
  if (!Array.isArray(evidence)) {
    return '';
  }
  const dropped = evidence.filter((entry) =>
    pointsOutside(entry, highlightCount),
  ).length;
  return dropped === 0
    ? ''
    : ` ${dropped} evidence entr${dropped === 1 ? 'y was' : 'ies were'} dropped: highlight index out of range (the item has ${highlightCount} highlight(s), indexes start at 0).`;
}

/**
 * Evidence after an item's highlights are replaced: each entry follows its
 * highlight's text to the highlight's index in the new list, and an entry
 * whose text is gone is dropped. Repeated texts are matched in order.
 * Entries that do not point at a highlight are left as they are.
 */
export function remapEvidenceToHighlights(
  evidence: unknown[],
  oldHighlights: unknown[],
  newHighlights: unknown[],
): unknown[] {
  const taken = new Set<number>();
  const newIndexOf = new Map<number, number>();
  oldHighlights.forEach((text, oldIndex) => {
    const newIndex = newHighlights.findIndex(
      (candidate, index) => candidate === text && !taken.has(index),
    );
    if (newIndex !== -1) {
      taken.add(newIndex);
      newIndexOf.set(oldIndex, newIndex);
    }
  });

  return evidence
    .flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.highlight !== 'number') {
        return [entry];
      }
      const newIndex = newIndexOf.get(entry.highlight);
      return newIndex === undefined ? [] : [{ ...entry, highlight: newIndex }];
    })
    .sort((a, b) => {
      const indexOf = (entry: unknown) =>
        isRecord(entry) && typeof entry.highlight === 'number'
          ? entry.highlight
          : Infinity;
      return indexOf(a) - indexOf(b);
    });
}

/**
 * Evidence merged by highlight index: an incoming entry replaces the stored
 * entry for its index and the other stored entries stay. Either side that
 * is not a list is treated as empty.
 */
export function mergeEvidenceByHighlight(
  existing: unknown,
  incoming: unknown,
): unknown[] {
  const stored: unknown[] = Array.isArray(existing) ? existing : [];
  const sent: unknown[] = Array.isArray(incoming) ? incoming : [];
  const replaced = new Set(
    sent.flatMap((entry) =>
      isRecord(entry) && typeof entry.highlight === 'number'
        ? [entry.highlight]
        : [],
    ),
  );
  return [
    ...stored.filter(
      (entry) =>
        !isRecord(entry) ||
        typeof entry.highlight !== 'number' ||
        !replaced.has(entry.highlight),
    ),
    ...sent,
  ];
}

/**
 * Brings metadata to the canonical shape without rejecting anything:
 * - legacy `{ "0": { key, value } }` entries become flat keys
 * - `skills` and `technologies` are coerced to string lists (legacy items
 *   may hold a string, a number, a mixed array or an object of lists) and lose case-insensitive
 *   duplicates, as does each evidence entry's `skills`
 * - when `highlightCount` is given, evidence pointing outside the item's
 *   highlights is dropped
 * Other values of the wrong type (evidence, details) are left as they are,
 * for the schema to report.
 */
export function normalizeItemMetadata(
  metadata: Record<string, unknown>,
  highlightCount?: number,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};

  for (const key in metadata) {
    const value = metadata[key];
    if (
      /^\d+$/.test(key) &&
      isRecord(value) &&
      'key' in value &&
      'value' in value
    ) {
      normalized[String(value.key)] = value.value;
    } else {
      normalized[key] = value;
    }
  }

  for (const key of ['skills', 'technologies']) {
    if (!(key in normalized) || normalized[key] === undefined) {
      continue;
    }
    const list = coerceStringList(normalized[key]);
    if (list === undefined) {
      delete normalized[key];
    } else {
      normalized[key] = dedupeStrings(list);
    }
  }

  if (Array.isArray(normalized.evidence)) {
    normalized.evidence = (normalized.evidence as unknown[])
      .filter(
        (entry) =>
          highlightCount === undefined || !pointsOutside(entry, highlightCount),
      )
      .map((entry) => {
        if (!isRecord(entry)) {
          return entry;
        }
        const next = { ...entry };
        if (next.metric === null) {
          delete next.metric;
        }
        if (Array.isArray(next.skills)) {
          next.skills = dedupeStrings(next.skills);
        }
        return next;
      });
  }

  return normalized;
}

export type ItemDataParseResult =
  { success: true; data: unknown } | { success: false; error: string };

/**
 * Normalizes and validates the `metadata` inside a profile item's data for
 * its section (About Me also takes `details`). Data without metadata is
 * returned unchanged. On success the data comes back with normalized metadata.
 */
export function parseItemDataMetadata(
  sectionType: SectionType,
  data: unknown,
): ItemDataParseResult {
  if (
    !isRecord(data) ||
    data.metadata === undefined ||
    data.metadata === null
  ) {
    return { success: true, data };
  }

  let metadata: unknown = data.metadata;

  // Legacy list form: [{ key, value }] becomes { key: value }
  if (
    Array.isArray(metadata) &&
    metadata.every((entry) => isRecord(entry) && typeof entry.key === 'string')
  ) {
    metadata = Object.fromEntries(
      (metadata as Array<{ key: string; value: unknown }>).map((entry) => [
        entry.key,
        entry.value,
      ]),
    );
  }

  if (isRecord(metadata)) {
    const highlightCount = Array.isArray(data.highlights)
      ? data.highlights.length
      : 0;
    metadata = normalizeItemMetadata(metadata, highlightCount);
  }

  const schema =
    sectionType === SectionType.ABOUT_ME
      ? aboutMeMetadataSchema
      : itemMetadataSchema;
  const result = schema.safeParse(metadata);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) =>
        issue.path.length > 0
          ? `metadata.${issue.path.join('.')}: ${issue.message}`
          : `metadata: ${issue.message}`,
      )
      .join('; ');
    return { success: false, error: `Invalid metadata. ${issues}` };
  }

  return { success: true, data: { ...data, metadata: result.data } };
}
