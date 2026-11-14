// prisma/seed-plan.ts
// What the seed writes, decided from what the database already holds. Nothing
// runs on import, and the database comes in as an argument, so a spec can drive
// it with a fake. prisma/seed.ts loads the files and calls these.
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import type { TemplatePersona } from '../src/cv/sample-cv/template-persona';

export interface StyleSeed {
  key: string;
  name: string;
  description: string;
  sort_order: number;
}

export interface ExistingStyle {
  id: string;
  name: string;
  description: string | null;
  sort_order: number;
}

export interface TemplateSeed {
  seed_key: string;
  name: string;
  description: string;
  layout_html: string;
  sections: Record<string, string>;
  global_css: string;
  section_css: Record<string, string>;
  style_variables: Prisma.InputJsonValue;
  scene_js?: string | null;
  /** The template's own sample persona; none (null) writes DB null. */
  sample_persona?: TemplatePersona | null;
  /** The description per site locale (`{ es: "..." }`); none (null) writes DB null. */
  description_translations?: Record<string, string> | null;
  /** The written persona per site locale (the stored persona with the translated cv); none (null) writes DB null. */
  sample_persona_translations?: Record<string, TemplatePersona> | null;
  has_photo_spot: boolean;
  is_public: boolean;
  styleIds: string[];
}

export interface ExistingTemplate {
  id: string;
  seed_key: string | null;
  name: string;
  description: string | null;
  layout_html: string;
  sections: unknown;
  global_css: string;
  section_css: unknown;
  style_variables: unknown;
  scene_js?: string | null;
  sample_persona?: unknown;
  description_translations?: unknown;
  sample_persona_translations?: unknown;
  has_photo_spot: boolean;
  is_public: boolean;
  styleRelations: Array<{ style_id: string }>;
}

/** What a change to these makes the stored card and page images wrong for. */
const DESIGN_FIELDS = [
  'layout_html',
  'sections',
  'global_css',
  'section_css',
  'style_variables',
  'scene_js',
  'sample_persona',
] as const;
/** A JSON column holds no JS null: DB null is written with Prisma.DbNull. */
const jsonOrDbNull = (value: unknown) => value ?? Prisma.DbNull;

const OTHER_FIELDS = [
  'name',
  'description',
  'description_translations',
  'is_public',
  'has_photo_spot',
] as const;

/**
 * The translated personas change the sample of their locale only: the images
 * of the other locales (`localized_previews`) are emptied, not the English ones.
 */
const TRANSLATION_FIELDS = ['sample_persona_translations'] as const;

/** The JSON columns written as DB null when the seed has none. */
const JSON_FIELDS: readonly string[] = [
  'sample_persona',
  'description_translations',
  'sample_persona_translations',
];

/**
 * The value in a form that compares by content: object keys sorted (jsonb
 * stores them in its own order, an array's order is kept) and every line
 * ending LF (the same seed checked out on Windows has CRLF).
 */
function canonical(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'string') return value.replace(/\r\n/g, '\n');
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonical(record[key])]),
    );
  }
  return value;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export interface StylePlan {
  create: StyleSeed[];
  update: StyleSeed[];
  unchanged: number;
}

export function planStyles(
  seeds: StyleSeed[],
  existing: ExistingStyle[],
): StylePlan {
  const byId = new Map(existing.map((style) => [style.id, style]));
  const plan: StylePlan = { create: [], update: [], unchanged: 0 };
  for (const seed of seeds) {
    const row = byId.get(seed.key);
    if (!row) {
      plan.create.push(seed);
    } else if (
      sameValue(row.name, seed.name) &&
      sameValue(row.description, seed.description) &&
      row.sort_order === seed.sort_order
    ) {
      plan.unchanged++;
    } else {
      plan.update.push(seed);
    }
  }
  return plan;
}

export interface TemplatePlan {
  action: 'create' | 'update' | 'unchanged';
  /** The row to create (action create). */
  create?: Record<string, unknown>;
  /** Only the fields that differ (action update); absent when only relations are missing. */
  update?: Record<string, unknown>;
  /** The names of the fields that differ. */
  changed: string[];
  designChanged: boolean;
  /** Style ids the seed lists that the template is not yet related to. */
  missingStyleIds: string[];
  /** Style ids the seed lists that no style has. */
  unknownStyleIds: string[];
}

/**
 * What to write for one seed. A changed design field also empties the page
 * images (generate:thumbnails then draws the template again) and the old check,
 * as TemplateWriteService does when content changes. A name or description
 * change touches neither.
 */
export function planTemplate(
  seed: TemplateSeed,
  existing: ExistingTemplate | undefined,
  knownStyleIds: ReadonlySet<string>,
): TemplatePlan {
  const wanted = [...new Set(seed.styleIds)];
  const unknownStyleIds = wanted.filter((id) => !knownStyleIds.has(id));
  const validStyleIds = wanted.filter((id) => knownStyleIds.has(id));

  if (!existing) {
    // The style ids are relations, written after the row
    const row: Record<string, unknown> = {
      ...seed,
      scene_js: seed.scene_js ?? null,
      sample_persona: jsonOrDbNull(seed.sample_persona),
      description_translations: jsonOrDbNull(seed.description_translations),
      sample_persona_translations: jsonOrDbNull(
        seed.sample_persona_translations,
      ),
    };
    delete row.styleIds;
    return {
      action: 'create',
      create: row,
      changed: [],
      designChanged: false,
      missingStyleIds: validStyleIds,
      unknownStyleIds,
    };
  }

  const related = new Set(existing.styleRelations.map((r) => r.style_id));
  const missingStyleIds = validStyleIds.filter((id) => !related.has(id));
  const designChanged = DESIGN_FIELDS.some(
    (field) => !sameValue(existing[field], seed[field]),
  );
  const changed = [
    ...DESIGN_FIELDS,
    ...TRANSLATION_FIELDS,
    ...OTHER_FIELDS,
  ].filter((field) => !sameValue(existing[field], seed[field]));

  const update: Record<string, unknown> = {};
  for (const field of changed) {
    update[field] = JSON_FIELDS.includes(field)
      ? jsonOrDbNull(seed[field])
      : (seed[field] ?? null);
  }
  if (designChanged) {
    update.preview_pages = Prisma.DbNull;
    update.check_report = Prisma.DbNull;
    update.checked_at = null;
  }
  if (designChanged || changed.includes('sample_persona_translations')) {
    // The other locales' images show the old design or the old text
    update.localized_previews = Prisma.DbNull;
  }

  return {
    action:
      changed.length > 0 || missingStyleIds.length > 0 ? 'update' : 'unchanged',
    update: changed.length > 0 ? update : undefined,
    changed,
    designChanged,
    missingStyleIds,
    unknownStyleIds,
  };
}

export type SeedDb = Pick<
  PrismaClient,
  'templateStyle' | 'template' | 'templateStyleRelation'
>;

export interface SeedLog {
  info(message: string): void;
  error(message: string, error?: unknown): void;
}

export interface SeedCounts {
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** "1 created, 12 unchanged": the non-zero counts only. */
export function summarize(label: string, counts: SeedCounts): string {
  const parts = (['created', 'updated', 'unchanged', 'failed'] as const)
    .filter((name) => counts[name] > 0)
    .map((name) => `${counts[name]} ${name}`);
  return `${label}: ${parts.length > 0 ? parts.join(', ') : 'nothing to seed'}.`;
}

/** Writes the missing and the differing styles; returns the ids of every style that exists afterwards. */
export async function seedStyles(
  db: SeedDb,
  seeds: StyleSeed[],
  log: SeedLog,
): Promise<SeedCounts & { knownIds: Set<string> }> {
  const existing = await db.templateStyle.findMany({
    select: { id: true, name: true, description: true, sort_order: true },
  });
  const plan = planStyles(seeds, existing);
  const counts = {
    created: 0,
    updated: 0,
    unchanged: plan.unchanged,
    failed: 0,
  };
  const knownIds = new Set(existing.map((style) => style.id));

  for (const seed of plan.create) {
    try {
      await db.templateStyle.create({
        data: {
          id: seed.key,
          name: seed.name,
          description: seed.description,
          sort_order: seed.sort_order,
        },
      });
      knownIds.add(seed.key);
      counts.created++;
      log.info(`Created style: "${seed.name}" with id: ${seed.key}`);
    } catch (error) {
      counts.failed++;
      log.error(`Failed to create style ${seed.key}: ${message(error)}`);
    }
  }
  for (const seed of plan.update) {
    try {
      await db.templateStyle.update({
        where: { id: seed.key },
        data: {
          name: seed.name,
          description: seed.description,
          sort_order: seed.sort_order,
        },
      });
      counts.updated++;
      log.info(`Updated style: "${seed.name}" with id: ${seed.key}`);
    } catch (error) {
      counts.failed++;
      log.error(`Failed to update style ${seed.key}: ${message(error)}`);
    }
  }
  return { ...counts, knownIds };
}

/** Writes the missing and the differing templates and their missing style relations. */
export async function seedTemplates(
  db: SeedDb,
  seeds: TemplateSeed[],
  knownStyleIds: ReadonlySet<string>,
  log: SeedLog,
): Promise<SeedCounts & { designChanged: number }> {
  const existing = await db.template.findMany({
    where: { seed_key: { in: seeds.map((seed) => seed.seed_key) } },
    select: {
      id: true,
      seed_key: true,
      name: true,
      description: true,
      layout_html: true,
      sections: true,
      global_css: true,
      section_css: true,
      style_variables: true,
      scene_js: true,
      sample_persona: true,
      description_translations: true,
      sample_persona_translations: true,
      has_photo_spot: true,
      is_public: true,
      styleRelations: { select: { style_id: true } },
    },
  });
  const bySeedKey = new Map(existing.map((row) => [row.seed_key, row]));
  const counts = {
    created: 0,
    updated: 0,
    unchanged: 0,
    failed: 0,
    designChanged: 0,
  };

  for (const seed of seeds) {
    try {
      const row = bySeedKey.get(seed.seed_key);
      const plan = planTemplate(seed, row, knownStyleIds);
      for (const id of plan.unknownStyleIds) {
        log.error(
          `Cannot assign template "${seed.name}" to style: Style with key "${id}" not found`,
        );
      }

      let templateId = row?.id;
      if (plan.action === 'create') {
        const created = await db.template.create({
          data: plan.create as Prisma.TemplateCreateInput,
        });
        templateId = created.id;
      } else if (plan.update) {
        await db.template.update({
          where: { id: row!.id },
          data: plan.update,
        });
      }
      if (plan.missingStyleIds.length > 0) {
        await db.templateStyleRelation.createMany({
          data: plan.missingStyleIds.map((style_id) => ({
            template_id: templateId!,
            style_id,
          })),
          skipDuplicates: true,
        });
      }

      if (plan.action === 'create') {
        counts.created++;
        log.info(`Created template: "${seed.name}" with id: ${templateId}`);
      } else if (plan.action === 'update') {
        counts.updated++;
        if (plan.designChanged) counts.designChanged++;
        const what = [
          ...plan.changed,
          ...(plan.missingStyleIds.length > 0
            ? [`styles +${plan.missingStyleIds.join(', +')}`]
            : []),
        ];
        log.info(`Updated template: "${seed.name}" (${what.join(', ')})`);
      } else {
        counts.unchanged++;
      }
    } catch (error) {
      counts.failed++;
      log.error(`Failed to seed template "${seed.name}": ${message(error)}`);
    }
  }
  return counts;
}
