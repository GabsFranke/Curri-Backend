import 'dotenv/config';
// prisma/seed.ts
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import { hasPhotoSpot } from '../src/cv/template-binder';
import {
  checkSeedPersona,
  loadSeedTranslations,
} from './seed_data/load-seed-folder';
import {
  seedStyles,
  seedTemplates,
  summarize,
  type SeedLog,
  type StyleSeed,
  type TemplateSeed,
} from './seed-plan';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

// Load all style data from individual JSON files
export function loadStyleData(): StyleSeed[] {
  const stylesDir = path.join(__dirname, 'seed_data', 'styles');

  if (!fs.existsSync(stylesDir)) {
    console.warn(
      `Styles directory not found at ${stylesDir}. No styles will be seeded.`,
    );
    return [];
  }

  try {
    const files = fs.readdirSync(stylesDir);
    const styleFiles = files.filter(
      (file) => file.endsWith('.json') && file !== 'README.md',
    );

    const styles: StyleSeed[] = [];
    for (const file of styleFiles) {
      const filePath = path.join(stylesDir, file);
      const fileContent = fs.readFileSync(filePath, 'utf-8');
      const styleData = JSON.parse(fileContent) as StyleSeed;
      styles.push(styleData);
    }

    // Sort styles by sort_order
    return styles.sort((a, b) => a.sort_order - b.sort_order);
  } catch (error) {
    console.error(`Failed to load style data: ${error}`);
    return [];
  }
}

// Reads every template folder under seed_data/templates: the data its index.ts
// exports. A folder that cannot be read is logged and counted as failed.
export function loadTemplateSeeds(): { seeds: TemplateSeed[]; failed: number } {
  const templatesDir = path.join(__dirname, 'seed_data', 'templates');
  const seeds: TemplateSeed[] = [];
  let failed = 0;

  if (!fs.existsSync(templatesDir)) {
    console.warn(
      `Templates directory not found at ${templatesDir}. No templates will be seeded.`,
    );
    return { seeds, failed };
  }

  const templateDirs = fs
    .readdirSync(templatesDir, { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name);

  for (const templateKey of templateDirs) {
    const indexFilePath = path.join(templatesDir, templateKey, 'index.ts');

    if (!fs.existsSync(indexFilePath)) {
      console.warn(
        `Skipping template directory "${templateKey}": index.ts not found`,
      );
      continue;
    }

    try {
      delete require.cache[require.resolve(indexFilePath)];
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const templateData = require(indexFilePath) as Record<
        string,
        Partial<TemplateSeed> | undefined
      >;
      const templateExportKey = Object.keys(templateData).find(
        (key) => key !== 'default' && typeof templateData[key] === 'object',
      );

      if (!templateExportKey || !templateData[templateExportKey]) {
        console.warn(
          `Skipping template "${templateKey}": Invalid template data format`,
        );
        continue;
      }

      const info = templateData[templateExportKey];
      const layoutHtml = info.layout_html || '';
      const sections = info.sections || {};
      const samplePersona =
        info.sample_persona == null
          ? null
          : checkSeedPersona(info.sample_persona, `Template "${templateKey}"`);
      const translations = loadSeedTranslations(
        path.join(templatesDir, templateKey),
        samplePersona,
      );
      seeds.push({
        seed_key: info.seed_key || templateKey,
        name: info.name || templateKey,
        description: info.description || `Template: ${templateKey}`,
        layout_html: layoutHtml,
        sections,
        global_css: info.global_css || '',
        section_css: info.section_css || {},
        style_variables: info.style_variables || {},
        scene_js: info.scene_js ?? null,
        sample_persona: samplePersona,
        ...translations,
        has_photo_spot: hasPhotoSpot(layoutHtml, sections),
        is_public: info.is_public !== undefined ? info.is_public : true,
        styleIds: info.styleIds || [],
      });
    } catch (error) {
      failed++;
      console.error(`Failed to load template "${templateKey}":`, error);
    }
  }
  return { seeds, failed };
}

const log: SeedLog = {
  info: (message) => console.log(message),
  error: (message) => console.error(message),
};

async function main() {
  const styles = await seedStyles(prisma, loadStyleData(), log);
  console.log(summarize('Styles', styles));

  const { seeds, failed: unreadable } = loadTemplateSeeds();
  const templates = await seedTemplates(prisma, seeds, styles.knownIds, log);
  templates.failed += unreadable;
  console.log(summarize('Templates', templates));

  if (templates.designChanged > 0) {
    console.log(
      `${templates.designChanged} template design(s) changed: run npm run generate:thumbnails to redraw their images.`,
    );
  }

  const failed = styles.failed + templates.failed;
  if (failed > 0) {
    console.error(`${failed} item(s) failed to seed.`);
    process.exitCode = 1;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
