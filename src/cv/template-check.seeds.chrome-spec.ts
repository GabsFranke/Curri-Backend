import * as fs from 'fs';
import * as path from 'path';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { HandlebarsService } from './handlebars.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateCheckService } from './template-check.service';
import type {
  TemplateCheckReport,
  TemplateParts,
} from './template-check.service';
import { CV_LEAF_FIELDS } from './cv-fields';

/**
 * Report-only stage: the check runs on all seeded templates and each seed is
 * compared with what it is known not to show today. A seed that gets worse
 * fails, and so does one that got better while the map below still lists
 * the field, so the map shrinks to empty as seeds are fixed.
 */
const KNOWN_GAPS: Record<string, string[]> = {
  'ats-corporate': [
    'about_me.links.*.key',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.expiration_date',
    'publications.*.url',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.highlights.*',
  ],
  'ats-modern': [
    'about_me.links.*.key',
    'education.*.gpa',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.expiration_date',
    'awards.*.description',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.description',
    'volunteer_experience.*.highlights.*',
  ],
  'classic-columnar': [
    'about_me.links.*.key',
    'experience.*.location',
    'education.*.field_of_study',
    'education.*.gpa',
    'skills.summary_text',
    'skills.categorized.*.category_name',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.date_obtained',
    'certifications.*.expiration_date',
    'awards.*.date_awarded',
    'awards.*.description',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.description',
    'volunteer_experience.*.highlights.*',
  ],
  'classic-harmony': [
    'about_me.email',
    'about_me.phone',
    'about_me.address',
    'about_me.links.*.key',
    'about_me.links.*.value',
    'experience.*.location',
    'education.*.field_of_study',
    'education.*.description',
    'projects.*.start_date',
    'projects.*.end_date',
    'skills.summary_text',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.date_obtained',
    'certifications.*.expiration_date',
    'awards.*.date_awarded',
    'awards.*.description',
    'publications.*.publication_date',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.start_date',
    'volunteer_experience.*.end_date',
    'volunteer_experience.*.description',
    'volunteer_experience.*.highlights.*',
  ],
  'classic-professional': [
    'about_me.phone',
    'about_me.links.*.key',
    'experience.*.location',
    'experience.*.description',
    'education.*.field_of_study',
    'education.*.gpa',
    'skills.summary_text',
    'skills.categorized.*.category_name',
    'certifications.*.name',
    'certifications.*.issuing_organization',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.date_obtained',
    'certifications.*.expiration_date',
    'awards.*.name',
    'awards.*.awarding_body',
    'awards.*.date_awarded',
    'awards.*.description',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.description',
    'languages.*.language_name',
    'languages.*.proficiency',
  ],
  'corporate-creative-fusion': [
    'about_me.links.*.key',
    'experience.*.highlights.*',
    'education.*.description',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.expiration_date',
    'awards.*.description',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.highlights.*',
  ],
  'modern-professional': [
    'about_me.links.*.key',
    'education.*.gpa',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.expiration_date',
    'awards.*.description',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.description',
    'volunteer_experience.*.highlights.*',
  ],
  'the-executive': [
    'about_me.links.*.key',
    'education.*.gpa',
    'certifications.*.credential_id',
    'certifications.*.credential_url',
    'certifications.*.expiration_date',
    'awards.*.description',
    'publications.*.url',
    'publications.*.description',
    'volunteer_experience.*.cause',
    'volunteer_experience.*.start_date',
    'volunteer_experience.*.end_date',
    'volunteer_experience.*.highlights.*',
  ],
};

/**
 * Delete targets that are not a real list item today, with the same rule: the
 * record must match exactly, so it shrinks to empty as seeds are fixed.
 * classic-professional marks the education description (a text field, not a
 * list item) as deletable; corporate-creative-fusion marks each link's value,
 * not the link.
 */
const KNOWN_INVALID_DELETE_TARGETS: Record<string, string[]> = {
  'classic-professional': [
    'education.0.description',
    'education.1.description',
  ],
  'corporate-creative-fusion': [
    'about_me.links.0.value',
    'about_me.links.1.value',
  ],
};

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;
const logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

const templatesDir = path.join(
  __dirname,
  '..',
  '..',
  'prisma',
  'seed_data',
  'templates',
);
const seedKeys = fs
  .readdirSync(templatesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => fs.existsSync(path.join(templatesDir, name, 'index.ts')));

const loadSeed = (key: string): TemplateParts => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(templatesDir, key, 'index.ts')) as Record<
    string,
    TemplateParts | undefined
  >;
  const seed = Object.values(mod).find((v) => v && v.sections);
  if (!seed) throw new Error(`No template data exported by seed ${key}`);
  return seed;
};

describe('template check on the seeded templates', () => {
  let pool: BrowserPoolService;
  let service: TemplateCheckService;
  const reports: Record<string, TemplateCheckReport> = {};
  const gapsOf = (key: string) =>
    reports[key].fields.filter((f) => f.status !== 'ok').map((f) => f.path);

  beforeAll(async () => {
    pool = new BrowserPoolService(configService, logger);
    const handlebars = new HandlebarsService();
    const style = new StyleGenerationService();
    service = new TemplateCheckService(
      null as unknown as PrismaService,
      pool,
      new TemplateCompositionService(
        null as unknown as PrismaService,
        handlebars,
        style,
      ),
      handlebars,
      style,
    );
    for (const key of seedKeys) {
      reports[key] = await service.checkParts(loadSeed(key));
    }
    const rows = seedKeys.map((key) => {
      const r = reports[key];
      const ok = r.fields.filter((f) => f.status === 'ok').length;
      const counts: Record<string, number> = {};
      for (const f of r.fields) counts[f.status] = (counts[f.status] ?? 0) + 1;
      const other = Object.entries(counts)
        .filter(([status]) => status !== 'ok')
        .map(([status, n]) => `${status} ${n}`)
        .join(', ');
      return `${key.padEnd(28)} ${String(ok).padStart(2)}/${CV_LEAF_FIELDS.length}  ${r.passed ? 'PASS' : 'fail'}  delete ${r.deleteTargets.total - r.deleteTargets.invalid.length}/${r.deleteTargets.total}  overflow ${r.overflowPx}px  ${other}`;
    });
    console.log(`template check, seeds\n${rows.join('\n')}`);
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  it('finds every seed', () => {
    expect(seedKeys).toHaveLength(8);
    expect(Object.keys(KNOWN_GAPS).every((k) => seedKeys.includes(k))).toBe(
      true,
    );
    expect(
      Object.keys(KNOWN_INVALID_DELETE_TARGETS).every((k) =>
        seedKeys.includes(k),
      ),
    ).toBe(true);
  });

  describe.each(seedKeys)('%s', (key) => {
    it('compiles, has no scripts and renders an empty CV', () => {
      expect(reports[key].renderError).toBeUndefined();
      expect(reports[key].scripts).toBe(0);
      expect(reports[key].emptyCvRenders).toBe(true);
    });

    it('shows no field it did not already miss', () => {
      const known = KNOWN_GAPS[key] ?? [];
      expect(gapsOf(key).filter((f) => !known.includes(f))).toEqual([]);
    });

    it('has exactly the invalid delete targets that are recorded', () => {
      expect([...reports[key].deleteTargets.invalid].sort()).toEqual(
        [...(KNOWN_INVALID_DELETE_TARGETS[key] ?? [])].sort(),
      );
    });

    it('is no better than KNOWN_GAPS says (remove fixed fields from the map)', () => {
      const gaps = gapsOf(key);
      expect((KNOWN_GAPS[key] ?? []).filter((f) => !gaps.includes(f))).toEqual(
        [],
      );
    });
  });
});
