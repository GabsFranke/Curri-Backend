import 'dotenv/config';
// backend/prisma/scripts/extract-templates.ts
// Writes stored templates out as seed folders in prisma/seed_data/templates, in
// the format load-seed-folder.ts reads: meta.json, layout.hbs, styles.css,
// style-variables.json, sections/<key>.hbs|.css, scene.js for a 3D template,
// and the one-line index.ts the seed requires. A seed is always public.
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';
import { writeSeedFolderFiles } from '../../src/cv/scripts/try-template.lib';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

const TEMPLATES_DIR = path.join(__dirname, '..', 'seed_data', 'templates');
// The folder name becomes the seed key and the export name
const FOLDER_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

const include = { styleRelations: { select: { style_id: true } } } as const;

const USAGE = [
  'Usage:',
  '  npm run extract:templates -- <template-id-1> [template-id-2] ...',
  '  npm run extract:templates -- --user <user-id>',
].join('\n');

async function loadTemplates(args: string[]) {
  if (args[0] === '--user') {
    const userId = args[1];
    if (!userId) throw new Error(`--user needs a user id.\n${USAGE}`);
    const templates = await prisma.template.findMany({
      where: { auth0_user_id: userId },
      include,
      orderBy: { created_at: 'asc' },
    });
    console.log(`Found ${templates.length} template(s) for user ${userId}.`);
    return templates;
  }

  const templates = await prisma.template.findMany({
    where: { id: { in: args } },
    include,
  });
  for (const id of args) {
    if (!templates.some((template) => template.id === id)) {
      console.error(`Template "${id}" not found`);
    }
  }
  return templates;
}

/** The seed key, or the name made into one. */
function folderName(template: { seed_key: string | null; name: string }) {
  return (
    template.seed_key ||
    template.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  );
}

/** spec-sheet becomes spec_sheetData, the name the other seeds export. */
function exportName(folder: string) {
  const name = `${folder.replace(/[^a-zA-Z0-9_]/g, '_')}Data`;
  return /^[0-9]/.test(name) ? `_${name}` : name;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error(`Please provide template IDs or --user <user-id>.\n${USAGE}`);
    process.exit(1);
  }

  const templates = await loadTemplates(args);
  const written = new Set<string>();
  let failed = 0;

  for (const template of templates) {
    const label = `"${template.name}" (${template.id})`;
    const folder = folderName(template);
    if (!FOLDER_PATTERN.test(folder)) {
      console.error(
        `Skipping ${label}: "${folder}" cannot be a seed folder name; give the template a seed_key or a name with letters or digits`,
      );
      failed++;
      continue;
    }
    if (written.has(folder)) {
      console.error(
        `Skipping ${label}: another template in this run already wrote ${folder}/`,
      );
      failed++;
      continue;
    }

    const dir = path.join(TEMPLATES_DIR, folder);
    const replaced = fs.existsSync(dir);
    try {
      // A section deleted from the template must not stay behind as a file
      fs.rmSync(dir, { recursive: true, force: true });
      writeSeedFolderFiles(dir, {
        name: template.name,
        description: template.description ?? '',
        styleIds: template.styleRelations.map((relation) => relation.style_id),
        layoutHtml: template.layout_html,
        globalCss: template.global_css,
        styleVariables: template.style_variables,
        sections: template.sections as Record<string, string>,
        sectionCss: template.section_css as Record<string, string>,
        sceneJs: template.scene_js,
      });
      fs.writeFileSync(
        path.join(dir, 'index.ts'),
        `import { loadSeedFolder } from '../../load-seed-folder';\n\nexport const ${exportName(folder)} = loadSeedFolder(__dirname);\n`,
        'utf-8',
      );
      written.add(folder);
      console.log(
        `${replaced ? 'Replaced' : 'Wrote'} ${folder}/ from ${label}${template.scene_js ? ' with scene.js' : ''}`,
      );
    } catch (error) {
      failed++;
      console.error(`Failed to extract ${label}:`, error);
    }
  }

  console.log(
    `Extracted ${written.size} of ${templates.length} template(s) to ${TEMPLATES_DIR}`,
  );
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error('Error extracting templates:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
