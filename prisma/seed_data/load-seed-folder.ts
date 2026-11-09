// prisma/seed_data/load-seed-folder.ts
// Reads a template seed folder made only of plain files and returns what a seed
// exports. It evaluates nothing: a folder is data, so a design from outside can
// be stored and reviewed without its files ever running as code. It sits
// outside prisma/seed_data/templates/ because the specs read every folder there.
import * as fs from 'fs';
import * as path from 'path';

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
 * Loads dir (named after the seed key): meta.json, layout.hbs, styles.css,
 * style-variables.json, sections/<key>.hbs and sections/<key>.css, plus
 * scene.js when the template is 3D (kept as text for the server's bake, never
 * run here). Throws a clear error on a missing file or a wrongly typed value.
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
    is_public: true,
  };
}
