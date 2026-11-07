import * as fs from 'fs';
import sharp from 'sharp';
import {
  PORTRAIT_SOURCES,
  type PortraitSource,
} from '../sample-cv/portrait-sources';
import { PORTRAIT_DIR, portraitFile } from '../sample-cv/sample-cv';

/**
 * Downloads the personas' photos listed in sample-cv/portrait-sources.ts from
 * Unsplash's image CDN (no key needed, one at a time) and writes each as
 * src/cv/assets/personas/<persona>.webp, 480 by 600. Commit the files; then
 * regenerate the template images (npm run regenerate:thumbnails).
 *
 *   npm run personas:photos                       the missing ones
 *   npm run personas:photos -- --force            all of them again
 *   npm run personas:photos -- --only maya-chen   some of them (comma-separated)
 */

export const PORTRAIT_WIDTH = 480;
export const PORTRAIT_HEIGHT = 600;
const PORTRAIT_QUALITY = 80;
const REQUEST_TIMEOUT_MS = 60_000;

/** The photo as a JPEG 1600 wide: room for a sharp 480 by 600 crop of a face. */
export function sizedImageUrl(image: string): string {
  const url = new URL(image);
  url.searchParams.set('w', '1600');
  url.searchParams.set('fm', 'jpg');
  url.searchParams.set('q', '85');
  return url.toString();
}

/** The photo as the persona's portrait: the 4:5 area `crop` gives (or the most salient one), 480 by 600, as a WebP. */
export async function toPortrait(
  image: Buffer,
  crop?: PortraitSource['crop'],
): Promise<Buffer> {
  const upright = await sharp(image).rotate().toBuffer();
  let picture = sharp(upright);
  if (crop) {
    const { width = 0, height = 0 } = await picture.metadata();
    const h = Math.min(
      Math.round(crop.h * height),
      height,
      Math.round((width * 5) / 4),
    );
    const w = Math.round((h * 4) / 5);
    const clamp = (value: number, max: number) =>
      Math.max(0, Math.min(Math.round(value), max));
    picture = picture.extract({
      left: clamp(crop.x * width - w / 2, width - w),
      top: clamp(crop.y * height - h / 2, height - h),
      width: w,
      height: h,
    });
  }
  return picture
    .resize(PORTRAIT_WIDTH, PORTRAIT_HEIGHT, {
      fit: 'cover',
      position: sharp.strategy.attention,
    })
    .webp({ quality: PORTRAIT_QUALITY, effort: 6 })
    .toBuffer();
}

export interface FetchArgs {
  force: boolean;
  only: string[] | null;
}

/** Reads the command line, or says what is wrong with it. */
export function parseArgs(
  argv: string[],
): { args: FetchArgs } | { error: string } {
  const args: FetchArgs = { force: false, only: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') args.force = true;
    else if (arg === '--only') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) {
        return { error: '--only needs a value' };
      }
      args.only = value.split(',').filter(Boolean);
    } else return { error: `Unknown argument: ${arg}` };
  }
  const unknown = (args.only ?? []).filter(
    (id) => !PORTRAIT_SOURCES.some((source) => source.persona === id),
  );
  if (unknown.length > 0) {
    return { error: `No photo listed for: ${unknown.join(', ')}` };
  }
  return { args };
}

async function download(image: string): Promise<Buffer> {
  const response = await fetch(sizedImageUrl(image), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Unsplash answered ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.error(parsed.error);
    process.exit(2);
  }
  const { args } = parsed;
  fs.mkdirSync(PORTRAIT_DIR, { recursive: true });
  const todo = PORTRAIT_SOURCES.filter(
    (source) =>
      (!args.only || args.only.includes(source.persona)) &&
      (args.force || !fs.existsSync(portraitFile(source.persona))),
  );
  console.log(`${todo.length} photo(s) to fetch.`);

  const failed: string[] = [];
  for (const [index, source] of todo.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      const image = await download(source.image);
      fs.writeFileSync(
        portraitFile(source.persona),
        await toPortrait(image, source.crop),
      );
      console.log(`  ${source.persona} <- ${source.page}`);
    } catch (error) {
      failed.push(source.persona);
      console.error(`  failed ${source.persona}: ${(error as Error).message}`);
    }
  }
  if (failed.length > 0) {
    console.error(
      `${failed.length} failed. Run again: npm run personas:photos -- --only ${failed.join(',')}`,
    );
    process.exit(1);
  }
  console.log(`Done. The photos are in ${PORTRAIT_DIR}.`);
}

if (require.main === module) {
  void main();
}
