import * as fs from 'fs';
import * as path from 'path';
import { SAMPLE_PERSONAS } from '../sample-cv/sample-cv';
import {
  checkPersonaPhoto,
  parsePersonaFile,
  type PhotoSource,
} from '../sample-cv/template-persona';
import { sizedImageUrl, toPortrait } from './fetch-persona-portraits';

/**
 * Makes the photo of a template's own sample persona from an Unsplash photo:
 * downloads the image from Unsplash's image CDN, crops it to 480 by 600 as a
 * WebP, writes <dir>/persona.webp and sets photo_source in <dir>/persona.json
 * (made as {} when missing; its cv is kept, persona and photo are removed).
 * It never opens unsplash.com pages, which refuse scripts: whoever calls it
 * finds the photo and passes its page, its images.unsplash.com address and the
 * photographer.
 *
 * Usage:
 *   npm run template:photo -- --page <unsplash page> --image <images.unsplash.com url> --photographer <name> --out <dir> [--crop x,y,h]
 *
 * --crop is the centre (x, y) and the height (h) of the 4:5 area to keep, as
 * fractions of the photo (as in portrait-sources.ts); without it the crop
 * follows what sharp finds most salient. The last line printed is
 * PHOTO_RESULT {json}. Exit 0 on success, 1 on a failure, 2 on a usage error.
 */

export const USAGE =
  'Usage: template:photo -- --page <unsplash page> --image <images.unsplash.com url> --photographer <name> --out <dir> [--crop x,y,h]';

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;
const IMAGE_HOST = 'images.unsplash.com';

export interface PhotoArgs {
  source: PhotoSource;
  out: string;
  crop?: { x: number; y: number; h: number };
}

export interface PhotoResult {
  ok: boolean;
  file: string | null;
  photo_source: PhotoSource | null;
  problems: string[];
}

/** The last line the script prints: one line, for the caller to parse. */
export function formatPhotoResult(result: PhotoResult): string {
  return `PHOTO_RESULT ${JSON.stringify({
    ok: result.ok,
    file: result.file,
    photo_source: result.photo_source,
    problems: result.problems,
  })}`;
}

function parseCrop(
  value: string,
): { crop: NonNullable<PhotoArgs['crop']> } | { error: string } {
  const parts = value.split(',').map((part) => part.trim());
  const [x, y, h] = parts.map(Number);
  const fraction = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
  if (
    parts.length !== 3 ||
    parts.some((part) => part === '') ||
    !fraction(x) ||
    !fraction(y) ||
    !fraction(h) ||
    h === 0
  ) {
    return {
      error: `--crop needs x,y,h as fractions of the photo between 0 and 1 (h above 0), such as 0.5,0.3,0.55 (got "${value}")`,
    };
  }
  return { crop: { x, y, h } };
}

/** The photo_source problems of persona.json's own rules, named once each. */
export function sourceProblems(source: PhotoSource): string[] {
  // A probe with a valid CV, so every problem found is about photo_source
  const parsed = parsePersonaFile({
    cv: SAMPLE_PERSONAS[0].cv,
    photo_source: source,
  });
  return 'problems' in parsed ? parsed.problems : [];
}

/** Reads the command line, or says what is wrong with it. */
export function parseArgs(
  argv: string[],
): { args: PhotoArgs } | { error: string } {
  const flags = ['--page', '--image', '--photographer', '--out', '--crop'];
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!flags.includes(arg)) {
      return {
        error: arg.startsWith('--')
          ? `Unknown option ${arg}`
          : `Unexpected argument "${arg}"`,
      };
    }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) {
      return { error: `${arg} needs a value` };
    }
    if (values[arg] !== undefined) return { error: `${arg} is given twice` };
    values[arg] = value;
  }
  for (const flag of ['--page', '--image', '--photographer', '--out']) {
    if (!values[flag]) return { error: `${flag} is required` };
  }
  const args: PhotoArgs = {
    source: {
      page: values['--page'],
      image: values['--image'],
      photographer: values['--photographer'],
    },
    out: values['--out'],
  };
  if (values['--crop'] !== undefined) {
    const crop = parseCrop(values['--crop']);
    if ('error' in crop) return crop;
    args.crop = crop.crop;
  }
  return { args };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The new text of persona.json: the existing one (none is {}) with
 * photo_source set, its cv kept, and persona and photo removed (a persona has
 * one source of photo). Other keys are kept as they are.
 */
export function mergePersonaFile(
  existing: string | undefined,
  source: PhotoSource,
): string {
  let current: unknown = {};
  if (existing !== undefined) {
    try {
      current = JSON.parse(existing);
    } catch {
      throw new Error('persona.json is not valid JSON');
    }
  }
  if (!isRecord(current)) {
    throw new Error('persona.json must be a JSON object');
  }
  const merged: Record<string, unknown> = { ...current, photo_source: source };
  delete merged.persona;
  delete merged.photo;
  return `${JSON.stringify(merged, null, 2)}\n`;
}

async function download(image: string): Promise<Buffer> {
  const url = new URL(sizedImageUrl(image));
  if (url.protocol !== 'https:' || url.hostname !== IMAGE_HOST) {
    throw new Error(`The image must be on https://${IMAGE_HOST}`);
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`Unsplash answered ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD_BYTES) {
    throw new Error('The image is too big to use');
  }
  return bytes;
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Returns the exit code. */
async function main(): Promise<number> {
  const result: PhotoResult = {
    ok: false,
    file: null,
    photo_source: null,
    problems: [],
  };
  const finish = (code: number) => {
    console.log(formatPhotoResult(result));
    return code;
  };

  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.error(`${parsed.error}\n${USAGE}`);
    result.problems = [parsed.error];
    return finish(2);
  }
  const { source, out, crop } = parsed.args;

  const invalid = sourceProblems(source);
  if (invalid.length > 0) {
    console.error(`The photo details have problems:\n${invalid.join('\n')}`);
    result.problems = invalid;
    return finish(1);
  }

  try {
    const personaFile = path.join(out, 'persona.json');
    const merged = mergePersonaFile(
      fs.existsSync(personaFile)
        ? fs.readFileSync(personaFile, 'utf-8')
        : undefined,
      source,
    );
    const photo = await toPortrait(await download(source.image), crop);
    const problems = await checkPersonaPhoto(photo);
    if (problems.length > 0) {
      console.error(`The photo has problems:\n${problems.join('\n')}`);
      result.problems = problems;
      return finish(1);
    }
    fs.mkdirSync(out, { recursive: true });
    const webp = path.join(out, 'persona.webp');
    fs.writeFileSync(webp, photo);
    fs.writeFileSync(personaFile, merged, 'utf-8');
    result.ok = true;
    result.file = webp;
    result.photo_source = source;
    return finish(0);
  } catch (error) {
    console.error(`The photo failed: ${errorText(error)}`);
    result.problems = [errorText(error)];
    return finish(1);
  }
}

if (require.main === module) {
  void main().then((code) => process.exit(code));
}
