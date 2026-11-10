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
  toStoredPersona,
  type TemplatePersona,
} from '../../src/cv/sample-cv/template-persona';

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
