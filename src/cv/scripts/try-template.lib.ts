import * as fs from 'fs';
import * as path from 'path';
import {
  SECTION_KEY_PATTERN,
  type SeedTranslations,
} from '../../../prisma/seed_data/load-seed-folder';
import { PLACEHOLDER_PHOTO } from '../constants/placeholder-photo';
import {
  toPersonaFile,
  type TemplatePersona,
} from '../sample-cv/template-persona';

/** The parts of try-template.ts that need no database or browser. */

export const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,60}$/;
const CV_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MAX_STYLES = 6;

export const USAGE =
  'Usage: template:try -- <folder> --user <auth0 sub> --out <dir> --seed-out <dir> [--cv <name>=<file.json> ...]';

/** Page-image names a --cv may not take: the built-in CV and the template's own persona. */
const RESERVED_CV_NAMES = ['sample', 'persona'];

export interface TemplateJson {
  slug: string;
  name: string;
  description: string;
  brief: string;
  styles: string[];
}

export interface TryArgs {
  folder: string;
  user: string;
  out: string;
  seedOut: string;
  cvs: { name: string; file: string }[];
}

export interface TryResult {
  passed: boolean;
  id: string | null;
  slug: string;
  name: string;
  /** Page count per CV: `sample`, `persona` (when the folder has a persona.json) and each --cv name. Empty on a failure. */
  pages: Record<string, number>;
}

/** The refusal message when this is a production environment, else null. */
export function productionRefusal(
  env: Record<string, string | undefined>,
): string | null {
  return env.NODE_ENV === 'production'
    ? 'template:try refuses to run with NODE_ENV=production. It writes templates and runs only in a sandbox.'
    : null;
}

/** Reads the command line, or says what is wrong with it. */
export function parseArgs(
  argv: string[],
): { args: TryArgs } | { error: string } {
  const values: Record<string, string> = {};
  const cvs: TryArgs['cvs'] = [];
  const positional: string[] = [];
  const flags = ['--user', '--out', '--seed-out', '--cv'];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    if (!flags.includes(arg)) return { error: `Unknown option ${arg}` };
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) {
      return { error: `${arg} needs a value` };
    }
    if (arg === '--cv') {
      const split = value.indexOf('=');
      const name = value.slice(0, split);
      const file = value.slice(split + 1);
      if (split === -1 || !CV_NAME_PATTERN.test(name) || file === '') {
        return {
          error: `--cv needs <name>=<file.json>, with a name of letters, digits, - and _ (got "${value}")`,
        };
      }
      if (
        RESERVED_CV_NAMES.includes(name) ||
        cvs.some((cv) => cv.name === name)
      ) {
        return {
          error: `--cv name "${name}" is already taken ("sample" is the built-in CV, "persona" the template's own persona)`,
        };
      }
      cvs.push({ name, file });
    } else if (values[arg] !== undefined) {
      return { error: `${arg} is given twice` };
    } else {
      values[arg] = value;
    }
  }

  if (positional.length !== 1) {
    return { error: 'Give exactly one template folder' };
  }
  for (const flag of ['--user', '--out', '--seed-out']) {
    if (!values[flag]) return { error: `${flag} is required` };
  }
  return {
    args: {
      folder: positional[0],
      user: values['--user'],
      out: values['--out'],
      seedOut: values['--seed-out'],
      cvs,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function lengthProblem(
  raw: Record<string, unknown>,
  key: string,
  max: number,
): string | null {
  const value = raw[key];
  if (typeof value !== 'string' || value.trim().length < 1) {
    return `${key} must be text, 1 to ${max} characters`;
  }
  return value.length > max
    ? `${key} is ${value.length} characters, over the ${max} allowed`
    : null;
}

/**
 * Checks template.json and names every problem at once. `existingSeeds` are
 * the folders of prisma/seed_data/templates, `knownStyles` the ids in the
 * templateStyle table.
 */
export function validateTemplateJson(
  raw: unknown,
  existingSeeds: string[],
  knownStyles: string[],
): { template: TemplateJson } | { problems: string[] } {
  if (!isRecord(raw)) {
    return { problems: ['template.json must be a JSON object'] };
  }
  const problems: string[] = [];

  if (typeof raw.slug !== 'string' || !SLUG_PATTERN.test(raw.slug)) {
    problems.push(
      `slug must match ${SLUG_PATTERN.source}: lowercase letters, digits and -, starting with a letter, 2 to 61 characters`,
    );
  } else if (existingSeeds.includes(raw.slug)) {
    problems.push(
      `slug "${raw.slug}" is already a seed folder in prisma/seed_data/templates`,
    );
  }
  for (const [key, max] of [
    ['name', 60],
    ['description', 300],
    ['brief', 500],
  ] as const) {
    const problem = lengthProblem(raw, key, max);
    if (problem) problems.push(problem);
  }

  const styles = raw.styles;
  if (
    !Array.isArray(styles) ||
    styles.length < 1 ||
    styles.length > MAX_STYLES ||
    styles.some((style) => typeof style !== 'string')
  ) {
    problems.push(`styles must be a list of 1 to ${MAX_STYLES} style ids`);
  } else {
    const unknown = styles.filter((id: string) => !knownStyles.includes(id));
    if (unknown.length > 0) {
      problems.push(`unknown style ids: ${unknown.join(', ')}`);
    }
    if (new Set(styles).size !== styles.length) {
      problems.push('styles lists the same id twice');
    }
  }

  if (problems.length > 0) return { problems };
  return { template: raw as unknown as TemplateJson };
}

/** The folders of a seed directory, or none when it does not exist. */
export function listSeedFolders(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

export interface TemplateFolder {
  /** Parsed template.json, undefined when it is missing or not JSON. */
  templateJson?: unknown;
  /** In write order: variables, layout, section markup, styles, section CSS. */
  files: { file: string; content: string }[];
  /** persona.json as text, when the folder has one; kept out of `files`. */
  personaJson?: string;
  /** persona.webp, the photo of a persona.json with a photo_source. */
  personaPhoto?: Buffer;
  problems: string[];
}

/** True when the persona.json text is an object with a photo_source (a persona with its own photo). */
export function hasPhotoSource(personaJson: string | undefined): boolean {
  if (personaJson === undefined) return false;
  try {
    const parsed: unknown = JSON.parse(personaJson);
    return isRecord(parsed) && 'photo_source' in parsed;
  } catch {
    return false;
  }
}

function readIfThere(dir: string, file: string): string | undefined {
  const full = path.join(dir, file);
  return fs.existsSync(full) && fs.statSync(full).isFile()
    ? fs.readFileSync(full, 'utf-8')
    : undefined;
}

/**
 * Reads a template folder. The files go in the order the write service needs:
 * variables first (the CSS is checked against them, and a 3D template's
 * scene.js bakes with their scene group), then scene.js when there is one,
 * then layout and section markup, then the CSS. A file in sections/ that is no
 * template file is kept at the end, for the write service to refuse with its
 * own message.
 */
export function readTemplateFolder(folder: string): TemplateFolder {
  const problems: string[] = [];
  const result: TemplateFolder = { files: [], problems };

  const json = readIfThere(folder, 'template.json');
  if (json === undefined) {
    problems.push('template.json is missing');
  } else {
    try {
      result.templateJson = JSON.parse(json);
    } catch {
      problems.push('template.json is not valid JSON');
    }
  }

  const variables = readIfThere(folder, 'variables.json');
  const layout = readIfThere(folder, 'layout.hbs');
  if (variables === undefined) problems.push('variables.json is missing');
  if (layout === undefined) problems.push('layout.hbs is missing');

  const sectionsDir = path.join(folder, 'sections');
  const sectionFiles = fs.existsSync(sectionsDir)
    ? fs
        .readdirSync(sectionsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `sections/${entry.name}`)
        .sort()
    : [];
  const read = (files: string[]) =>
    files.map((file) => ({
      file,
      content: fs.readFileSync(path.join(folder, file), 'utf-8'),
    }));
  const hbs = sectionFiles.filter((f) => f.endsWith('.hbs'));
  const css = sectionFiles.filter((f) => f.endsWith('.css'));
  const other = sectionFiles.filter(
    (f) => !hbs.includes(f) && !css.includes(f),
  );

  const personaFile = path.join(folder, 'persona.webp');
  result.personaJson = readIfThere(folder, 'persona.json');
  if (fs.existsSync(personaFile) && fs.statSync(personaFile).isFile()) {
    result.personaPhoto = fs.readFileSync(personaFile);
  }
  if (result.personaPhoto && !hasPhotoSource(result.personaJson)) {
    problems.push(
      'persona.webp is only used with a persona.json that has a photo_source',
    );
  }
  if (!result.personaPhoto && hasPhotoSource(result.personaJson)) {
    problems.push(
      'persona.json has a photo_source, so persona.webp is missing',
    );
  }

  const styles = readIfThere(folder, 'styles.css');
  const scene = readIfThere(folder, 'scene.js');
  result.files = [
    ...(variables === undefined
      ? []
      : [{ file: 'variables.json', content: variables }]),
    ...(scene === undefined ? [] : [{ file: 'scene.js', content: scene }]),
    ...(layout === undefined ? [] : [{ file: 'layout.hbs', content: layout }]),
    ...read(hbs),
    ...(styles === undefined ? [] : [{ file: 'styles.css', content: styles }]),
    ...read(css),
    ...read(other),
  ];
  return result;
}

/** A CV file as the data to render; a missing photo becomes the placeholder. */
export function readCvFile(file: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (error) {
    throw new Error(
      `Cannot read CV file ${file}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (!isRecord(parsed)) {
    throw new Error(`CV file ${file} must hold a JSON object`);
  }
  const aboutMe = isRecord(parsed.about_me) ? parsed.about_me : {};
  return {
    ...parsed,
    about_me: { ...aboutMe, photo: aboutMe.photo || PLACEHOLDER_PHOTO },
  };
}

/** Deletes the *.png files directly in dir (creating dir when missing); keeps the rest. */
export function clearPngs(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) {
      fs.rmSync(path.join(dir, entry.name));
    }
  }
}

/** Writes name-1.png, name-2.png and on, one per page. */
export function writePages(
  dir: string,
  name: string,
  pages: Uint8Array[],
): void {
  pages.forEach((page, i) =>
    fs.writeFileSync(path.join(dir, `${name}-${i + 1}.png`), page),
  );
}

/** The last line the script prints: one line, for the caller to parse. */
export function formatTryResult(result: TryResult): string {
  return `TRY_RESULT ${JSON.stringify({
    passed: result.passed,
    id: result.id,
    slug: result.slug,
    name: result.name,
    pages: result.pages,
  })}`;
}

/** What a stored template row holds that a seed folder needs. */
export interface SeedFolderInput {
  name: string;
  description: string;
  styleIds: string[];
  layoutHtml: string;
  globalCss: string;
  styleVariables: unknown;
  sections: Record<string, string>;
  sectionCss: Record<string, string>;
  /** A 3D template's three.js scene; written as scene.js when present. */
  sceneJs?: string | null;
  /** The template's sample persona; written as persona.json (and persona.webp for its own photo). */
  samplePersona?: TemplatePersona | null;
  /** The description and written persona in other languages; written as i18n/<lang>.json. */
  translations?: SeedTranslations;
}

/**
 * Writes a design as a seed folder of plain files, creating dir when missing:
 * meta.json, layout.hbs, styles.css, style-variables.json,
 * sections/<key>.hbs|.css and, for a 3D template, scene.js, for a template
 * with a sample persona, persona.json (and persona.webp) and, for a translated
 * one, i18n/<lang>.json (`{ description, persona?: { cv } }`). The seed only
 * reads them (scene.js runs in the server's bake, never in the seed), and the
 * owner's machine writes the only index.ts, so a design can travel as data.
 */
export function writeSeedFolderFiles(
  dir: string,
  input: SeedFolderInput,
): void {
  const keys = [
    ...Object.keys(input.sections),
    ...Object.keys(input.sectionCss),
  ];
  const bad = keys.find((key) => !SECTION_KEY_PATTERN.test(key));
  if (bad !== undefined) {
    throw new Error(
      `Section key "${bad}" must match ${SECTION_KEY_PATTERN.source}`,
    );
  }

  fs.mkdirSync(path.join(dir, 'sections'), { recursive: true });
  const write = (file: string, content: string) =>
    fs.writeFileSync(path.join(dir, file), content, 'utf-8');

  write(
    'meta.json',
    JSON.stringify(
      {
        name: input.name,
        description: input.description,
        styleIds: input.styleIds,
      },
      null,
      2,
    ),
  );
  write('layout.hbs', input.layoutHtml);
  write('styles.css', input.globalCss);
  write(
    'style-variables.json',
    JSON.stringify(input.styleVariables ?? {}, null, 2),
  );
  for (const [key, content] of Object.entries(input.sections)) {
    write(`sections/${key}.hbs`, content);
  }
  for (const [key, content] of Object.entries(input.sectionCss)) {
    write(`sections/${key}.css`, content);
  }
  if (input.sceneJs) write('scene.js', input.sceneJs);
  const persona = input.samplePersona;
  if (persona) {
    write('persona.json', JSON.stringify(toPersonaFile(persona), null, 2));
    if ('photo_data' in persona) {
      fs.writeFileSync(
        path.join(dir, 'persona.webp'),
        Buffer.from(persona.photo_data.replace(/^data:[^,]*,/, ''), 'base64'),
      );
    }
  }
  const descriptions = input.translations?.description_translations ?? {};
  const personas = input.translations?.sample_persona_translations ?? {};
  const locales = [
    ...new Set([...Object.keys(descriptions), ...Object.keys(personas)]),
  ].sort();
  if (locales.length > 0) {
    fs.mkdirSync(path.join(dir, 'i18n'), { recursive: true });
  }
  for (const locale of locales) {
    const translated = personas[locale];
    write(
      `i18n/${locale}.json`,
      JSON.stringify(
        {
          ...(descriptions[locale] === undefined
            ? {}
            : { description: descriptions[locale] }),
          ...(translated && 'cv' in translated
            ? { persona: { cv: translated.cv } }
            : {}),
        },
        null,
        2,
      ),
    );
  }
}
