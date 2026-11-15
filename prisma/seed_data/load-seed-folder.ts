// prisma/seed_data/load-seed-folder.ts
// Reads a template seed folder made only of plain files and returns what a seed
// exports. It evaluates nothing: a folder is data, so a design from outside can
// be stored and reviewed without its files ever running as code. It sits
// outside prisma/seed_data/templates/ because the specs read every folder there.
import * as fs from 'fs';
import * as path from 'path';
import {
  parsePersonaFile,
  parseStoredPersona,
  toPersonaFile,
  toStoredPersona,
  type TemplatePersona,
} from '../../src/cv/sample-cv/template-persona';
import type { SamplePersonaCv } from '../../src/cv/sample-cv/sample-persona';
import { SITE_LANGUAGES } from '../../src/users/site-languages';

export const SECTION_KEY_PATTERN = /^[a-z_]+$/;

export interface LoadedSeed {
  seed_key: string;
  name: string;
  description: string;
  styleIds: string[];
  layout_html: string;
  sections: Record<string, string>;
  global_css: string;
  section_css: Record<string, string>;
  style_variables: Record<string, unknown>;
  /** The three.js scene of a 3D template, read as text; absent otherwise. */
  scene_js?: string;
  /** The template's sample persona in its stored form; absent without a persona.json. */
  sample_persona?: TemplatePersona;
  is_public: true;
}

function readText(dir: string, file: string): string {
  const full = path.join(dir, file);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw new Error(`Seed folder ${dir}: ${file} is missing`);
  }
  return fs.readFileSync(full, 'utf-8');
}

function readJson(dir: string, file: string): unknown {
  const text = readText(dir, file);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Seed folder ${dir}: ${file} is not valid JSON`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A persona from a TS seed's export, checked as a persona.json (the forms with
 * no photo file) and returned in the stored form. An already stored form 3
 * (a folder seed's) is checked as stored. Throws with the problems.
 */
export function checkSeedPersona(
  value: unknown,
  label: string,
): TemplatePersona {
  if (isRecord(value) && 'photo_data' in value) {
    const stored = parseStoredPersona(value);
    if (!stored) throw new Error(`${label}: sample_persona is not valid`);
    return stored;
  }
  const parsed = parsePersonaFile(value);
  if ('problems' in parsed) {
    throw new Error(
      `${label}: sample_persona is not valid:\n${parsed.problems.map((p) => `- ${p}`).join('\n')}`,
    );
  }
  if ('photo_source' in parsed.value) {
    throw new Error(
      `${label}: sample_persona with a photo_source needs its photo, so it belongs in a seed folder with a persona.webp`,
    );
  }
  return toStoredPersona(parsed.value);
}

/**
 * persona.json and persona.webp of a folder: the stored persona, or undefined
 * without either. A TS seed whose persona has its own photo calls it with
 * `__dirname` for its `sample_persona`.
 */
export function loadSeedPersona(dir: string): TemplatePersona | undefined {
  const hasJson = fs.existsSync(path.join(dir, 'persona.json'));
  const hasPhoto = fs.existsSync(path.join(dir, 'persona.webp'));
  if (!hasJson) {
    if (hasPhoto) {
      throw new Error(
        `Seed folder ${dir}: persona.webp needs a persona.json with a photo_source`,
      );
    }
    return undefined;
  }
  const parsed = parsePersonaFile(readJson(dir, 'persona.json'));
  if ('problems' in parsed) {
    throw new Error(
      `Seed folder ${dir}: persona.json is not valid:\n${parsed.problems.map((p) => `- ${p}`).join('\n')}`,
    );
  }
  const needsPhoto = 'photo_source' in parsed.value;
  if (needsPhoto && !hasPhoto) {
    throw new Error(
      `Seed folder ${dir}: persona.json has a photo_source, so persona.webp is missing`,
    );
  }
  if (!needsPhoto && hasPhoto) {
    throw new Error(
      `Seed folder ${dir}: persona.webp is only used with a photo_source in persona.json`,
    );
  }
  return toStoredPersona(
    parsed.value,
    needsPhoto ? fs.readFileSync(path.join(dir, 'persona.webp')) : undefined,
  );
}

/**
 * Loads dir (named after the seed key): meta.json, layout.hbs, styles.css,
 * style-variables.json, sections/<key>.hbs and sections/<key>.css, plus
 * scene.js when the template is 3D (kept as text for the server's bake, never
 * run here), and persona.json with persona.webp when the template has its own
 * sample persona (checked by the persona rules; the photo's size is checked by
 * the seed spec). Throws a clear error on a missing file or a wrongly typed value.
 * `is_public` is always true and is never read from a file.
 */
export function loadSeedFolder(dir: string): LoadedSeed {
  const meta = readJson(dir, 'meta.json');
  if (!isRecord(meta)) {
    throw new Error(`Seed folder ${dir}: meta.json must be a JSON object`);
  }
  const { name, description, styleIds } = meta;
  if (typeof name !== 'string') {
    throw new Error(`Seed folder ${dir}: meta.json name must be a string`);
  }
  if (typeof description !== 'string') {
    throw new Error(
      `Seed folder ${dir}: meta.json description must be a string`,
    );
  }
  if (
    !Array.isArray(styleIds) ||
    styleIds.some((id) => typeof id !== 'string')
  ) {
    throw new Error(
      `Seed folder ${dir}: meta.json styleIds must be a list of strings`,
    );
  }

  const styleVariables = readJson(dir, 'style-variables.json');
  if (!isRecord(styleVariables)) {
    throw new Error(
      `Seed folder ${dir}: style-variables.json must be a JSON object`,
    );
  }

  const sectionsDir = path.join(dir, 'sections');
  if (!fs.existsSync(sectionsDir) || !fs.statSync(sectionsDir).isDirectory()) {
    throw new Error(`Seed folder ${dir}: the sections folder is missing`);
  }
  const sections: Record<string, string> = {};
  const sectionCss: Record<string, string> = {};
  for (const entry of fs.readdirSync(sectionsDir).sort()) {
    const match = /^([a-z_]+)\.(hbs|css)$/.exec(entry);
    if (!match) {
      throw new Error(
        `Seed folder ${dir}: sections/${entry} is not <key>.hbs or <key>.css with a key of ${SECTION_KEY_PATTERN.source}`,
      );
    }
    const content = readText(sectionsDir, entry);
    (match[2] === 'hbs' ? sections : sectionCss)[match[1]] = content;
  }

  const sceneJs = fs.existsSync(path.join(dir, 'scene.js'))
    ? readText(dir, 'scene.js')
    : undefined;
  const samplePersona = loadSeedPersona(dir);

  return {
    seed_key: path.basename(path.resolve(dir)),
    name,
    description,
    styleIds: styleIds as string[],
    layout_html: readText(dir, 'layout.hbs'),
    sections,
    global_css: readText(dir, 'styles.css'),
    section_css: sectionCss,
    style_variables: styleVariables,
    ...(sceneJs === undefined ? {} : { scene_js: sceneJs }),
    ...(samplePersona === undefined ? {} : { sample_persona: samplePersona }),
    is_public: true,
  };
}

/** What a template folder's `i18n/` holds, as the template's two translation columns store it; null for none. */
export interface SeedTranslations {
  /** `{ es: "..." }` */
  description_translations: Record<string, string> | null;
  /** `{ es: { ...the stored persona, with the translated cv } }` */
  sample_persona_translations: Record<string, TemplatePersona> | null;
}

const NO_TRANSLATIONS: SeedTranslations = {
  description_translations: null,
  sample_persona_translations: null,
};

/**
 * Reads `i18n/<lang>.json` of a template folder (`{ description, persona?: { cv } }`,
 * one file per site language other than English). A translated persona is the
 * stored persona with its cv replaced, photo fields as in the English; it is
 * checked by the persona rules and needs the template to have a written
 * persona. A missing i18n folder, file or key is no translation (the site
 * shows the English); a file that is not valid throws with the problems.
 */
export function loadSeedTranslations(
  dir: string,
  persona: TemplatePersona | null | undefined,
): SeedTranslations {
  const i18nDir = path.join(dir, 'i18n');
  if (!fs.existsSync(i18nDir) || !fs.statSync(i18nDir).isDirectory()) {
    return NO_TRANSLATIONS;
  }
  const descriptions: Record<string, string> = {};
  const personas: Record<string, TemplatePersona> = {};
  const locales = (SITE_LANGUAGES as readonly string[]).filter(
    (language) => language !== 'en',
  );
  for (const entry of fs.readdirSync(i18nDir).sort()) {
    const locale = /^([a-z]{2})\.json$/.exec(entry)?.[1];
    if (!locale || !locales.includes(locale)) {
      throw new Error(
        `Seed folder ${dir}: i18n/${entry} is not <language>.json of a site language other than en (${locales.join(', ')})`,
      );
    }
    const raw = readJson(i18nDir, entry);
    const where = `Seed folder ${dir}: i18n/${entry}`;
    if (!isRecord(raw)) throw new Error(`${where} must be a JSON object`);
    const unknown = Object.keys(raw).filter(
      (key) => key !== 'description' && key !== 'persona',
    );
    if (unknown.length > 0) {
      throw new Error(
        `${where} has keys it does not use: ${unknown.join(', ')}. Its keys are description and persona.`,
      );
    }
    if (raw.description !== undefined) {
      if (
        typeof raw.description !== 'string' ||
        raw.description.trim() === ''
      ) {
        throw new Error(`${where}: description must be a non-empty string`);
      }
      descriptions[locale] = raw.description;
    }
    if (raw.persona !== undefined) {
      if (!isRecord(raw.persona) || !('cv' in raw.persona)) {
        throw new Error(`${where}: persona must be { "cv": {...} }`);
      }
      if (!persona || !('cv' in persona)) {
        throw new Error(
          `${where}: persona is only for a template with a written persona (persona.json with a cv)`,
        );
      }
      const parsed = parsePersonaFile({
        ...toPersonaFile(persona),
        cv: raw.persona.cv,
      });
      if ('problems' in parsed) {
        throw new Error(
          `${where}: persona is not valid:\n${parsed.problems.map((p) => `- ${p}`).join('\n')}`,
        );
      }
      // A written persona has a cv, so does its checked translation
      const { cv } = parsed.value as { cv: SamplePersonaCv };
      personas[locale] = { ...persona, cv };
    }
  }
  return {
    description_translations:
      Object.keys(descriptions).length > 0 ? descriptions : null,
    sample_persona_translations:
      Object.keys(personas).length > 0 ? personas : null,
  };
}
