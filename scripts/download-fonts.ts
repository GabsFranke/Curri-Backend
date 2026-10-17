/**
 * Downloads the latin woff2 files for every Google font in AVAILABLE_FONTS so
 * the font library is self-hosted.
 *
 * PDF export previously depended on reaching fonts.googleapis.com at render
 * time, because the generated CSS carried a remote @import and the renderer
 * waits for the network to go idle. That made export fail on a slow or blocked
 * font fetch and silently fall back to default faces offline.
 *
 * Every family here is open source per the Google Fonts catalogue, so
 * redistribution is permitted. See src/cv/assets/fonts/LICENSES.md.
 *
 * Usage:
 *   npx ts-node scripts/download-fonts.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { AVAILABLE_FONTS } from '../src/common/config/fonts';

// A browser user agent is required, otherwise the API returns ttf rather
// than woff2.
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const OUT_DIR = path.join(__dirname, '..', 'src', 'cv', 'assets', 'fonts');

export const fontFileName = (family: string, weight: string | number) =>
  `${family.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${weight}.woff2`;

async function fetchCss(family: string, weight: string | number) {
  const url =
    `https://fonts.googleapis.com/css2?family=${family.replace(/\s/g, '+')}` +
    `:wght@${weight}&display=swap`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`css ${res.status} for ${family} ${weight}`);
  return res.text();
}

/**
 * Picks the latin subset. Google emits one @font-face per subset and labels
 * each with a preceding comment, so the block after the latin comment is the
 * one to keep. Falling back to the last block matches Google's own ordering,
 * where latin comes last.
 */
function extractLatinWoff2(css: string): string | null {
  const blocks = css.split('/*').map((b) => `/*${b}`);
  const latin = blocks.find((b) => /^\/\*\s*latin\s*\*\//.test(b.trim()));
  const target = latin || blocks[blocks.length - 1];
  const m = target.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/);
  return m ? m[1] : null;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const google = AVAILABLE_FONTS.filter((f) => f.provider === 'google');
  const manifest: Record<string, string> = {};
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  let bytes = 0;

  for (const font of google) {
    for (const weight of font.weights) {
      const file = fontFileName(font.label, weight);
      const dest = path.join(OUT_DIR, file);
      const key = `${font.label}:${weight}`;

      if (fs.existsSync(dest)) {
        manifest[key] = file;
        skipped++;
        continue;
      }

      try {
        const css = await fetchCss(font.label, weight);
        const url = extractLatinWoff2(css);
        if (!url) throw new Error('no latin woff2 in css');

        const res = await fetch(url, { headers: { 'User-Agent': UA } });
        if (!res.ok) throw new Error(`font ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(dest, buf);

        manifest[key] = file;
        downloaded++;
        bytes += buf.length;
        console.log(`  ${file} (${(buf.length / 1024).toFixed(0)} KB)`);
      } catch (error) {
        failed++;
        console.error(
          `  FAILED ${key}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
  );

  console.log(
    `\nDownloaded ${downloaded}, reused ${skipped}, failed ${failed}. ` +
      `${(bytes / 1024 / 1024).toFixed(2)} MB new. Manifest: ${
        Object.keys(manifest).length
      } entries.`,
  );

  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
