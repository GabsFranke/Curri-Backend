import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import * as fs from 'fs';
import * as path from 'path';
import { DatabaseModule } from '../../database/database.module';
import { PrismaService } from '../../database/prisma.service';
import { LoggerModule } from '../../logger/logger.module';
import { StorageModule } from '../../storage/storage.module';
import { BrowserPoolService } from '../browser-pool.service';
import { CssValidationService } from '../css-validation.service';
import { HandlebarsService } from '../handlebars.service';
import { LayoutValidationService } from '../layout-validation.service';
import { PdfGenerationService } from '../pdf-generation.service';
import { TemplateRepository } from '../repositories/template.repository';
import { StyleGenerationService } from '../style-generation.service';
import { TemplateCheckService } from '../template-check.service';
import { formatCheckReport } from '../template-check.util';
import { TemplateCompositionService } from '../template-composition.service';
import { TemplatePreviewService } from '../template-preview.service';
import { TemplateWriteService } from '../template-write.service';
import { TemplatesService } from '../templates.service';
import { ThumbnailDebounceService } from '../thumbnail-debounce.service';
import { ThumbnailGenerationService } from '../thumbnail-generation.service';
import { UserPhotoService } from '../user-photo.service';
import {
  clearPngs,
  formatTryResult,
  listSeedFolders,
  parseArgs,
  productionRefusal,
  readCvFile,
  readTemplateFolder,
  SLUG_PATTERN,
  USAGE,
  validateTemplateJson,
  writePages,
  writeSeedFolderFiles,
} from './try-template.lib';
import type { TemplateJson, TryArgs, TryResult } from './try-template.lib';

// Only what a try needs, never AppModule: no scheduler or background job
// starts. The card image is not wanted here, and the real debounce service
// would hold a timer that keeps the process alive, so a no-op stands in.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    LoggerModule,
    StorageModule,
  ],
  providers: [
    BrowserPoolService,
    CssValidationService,
    HandlebarsService,
    LayoutValidationService,
    PdfGenerationService,
    StyleGenerationService,
    TemplateCheckService,
    TemplateCompositionService,
    TemplatePreviewService,
    TemplateRepository,
    TemplatesService,
    TemplateWriteService,
    ThumbnailGenerationService,
    UserPhotoService,
    {
      provide: ThumbnailDebounceService,
      useValue: { scheduleTemplateThumbnailGeneration: () => undefined },
    },
  ],
})
class TryTemplateModule {}

/**
 * Tries a CV template design in a sandbox: saves the folder as a private
 * template of --user through the same write service the agent's tools use,
 * runs the real check, and on a pass renders the real PDF pages as PNGs and
 * writes the design as a seed folder for the owner to review.
 *
 * Usage:
 *   npm run template:try -- <folder> --user <auth0 sub> --out <dir> --seed-out <dir> [--cv <name>=<file.json> ...]
 *
 * <folder> holds template.json, layout.hbs, styles.css, variables.json and
 * sections/<key>.hbs|.css. The last line printed is TRY_RESULT {json}. Exit 0
 * on a pass, 1 on a failure or refusal, 2 on a usage error.
 *
 * Sandbox only: it refuses to run with NODE_ENV=production. It uses the
 * database in DATABASE_URL.
 */

const SEEDS_DIR = path.join(process.cwd(), 'prisma', 'seed_data', 'templates');

/** Nothing stale may be left to review after a failure. */
function clearStale(args: TryArgs, slug: string): void {
  clearPngs(args.out);
  if (SLUG_PATTERN.test(slug)) {
    fs.rmSync(path.join(args.seedOut, slug), { recursive: true, force: true });
  }
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function run(
  args: TryArgs,
  cvs: { name: string; data: Record<string, unknown> }[],
  result: TryResult,
): Promise<void> {
  const folder = readTemplateFolder(args.folder);
  const app = await NestFactory.createApplicationContext(TryTemplateModule, {
    logger: ['error', 'warn'],
  });
  try {
    const prisma = app.get(PrismaService);
    const raw = folder.templateJson as { slug?: unknown; name?: unknown };
    if (typeof raw?.slug === 'string') result.slug = raw.slug;
    if (typeof raw?.name === 'string') result.name = raw.name;

    const styleRows = await prisma.templateStyle.findMany({
      select: { id: true },
    });
    const checked =
      folder.templateJson === undefined
        ? { problems: [] as string[] }
        : validateTemplateJson(
            folder.templateJson,
            listSeedFolders(SEEDS_DIR),
            styleRows.map((style) => style.id),
          );
    const problems = [
      ...folder.problems,
      ...('problems' in checked ? checked.problems : []),
    ];
    if (problems.length > 0 || !('template' in checked)) {
      console.error(
        `The template folder has problems:\n${problems.map((p) => `- ${p}`).join('\n')}`,
      );
      return;
    }
    const template: TemplateJson = checked.template;

    if (
      !(await prisma.appUser.findUnique({
        where: { auth0_user_id: args.user },
      }))
    ) {
      console.error(`No user with the auth0 id "${args.user}" exists here.`);
      return;
    }

    // Written through the write service, which owns every template rule
    const row = await prisma.template.create({
      data: {
        name: template.name,
        description: template.description,
        auth0_user_id: args.user,
        is_public: false,
      },
      select: { id: true },
    });
    const write = app.get(TemplateWriteService);
    for (const { file, content } of folder.files) {
      try {
        await write.writeFile(row.id, args.user, file, content);
      } catch (error) {
        console.error(`${file} was refused:\n${errorText(error)}`);
        await prisma.template.delete({ where: { id: row.id } });
        return;
      }
    }
    result.id = row.id;

    await prisma.templateStyleRelation.createMany({
      data: template.styles.map((style_id) => ({
        template_id: row.id,
        style_id,
      })),
    });
    // Only the newest try of a name stays
    await prisma.template.deleteMany({
      where: {
        auth0_user_id: args.user,
        name: template.name,
        id: { not: row.id },
      },
    });

    const check = app.get(TemplateCheckService);
    const report = await check.checkTemplate(row.id);
    await check.storeReport(row.id, report);
    process.stdout.write(formatCheckReport(report));
    if (!report.passed || report.overflowPx > 0) return;

    // The earlier try's pictures and seed folder go before the new ones come
    clearPngs(args.out);
    fs.rmSync(path.join(args.seedOut, template.slug), {
      recursive: true,
      force: true,
    });
    const preview = app.get(TemplatePreviewService);
    const renders = [
      { name: 'sample', data: undefined },
      ...cvs.map((cv) => ({ name: cv.name, data: cv.data })),
    ];
    const pages: Record<string, number> = {};
    for (const { name, data } of renders) {
      const shots = await preview.generateTemplatePreviewById(row.id, data);
      writePages(args.out, name, shots);
      pages[name] = shots.length;
    }

    const stored = await prisma.template.findUniqueOrThrow({
      where: { id: row.id },
    });
    writeSeedFolderFiles(path.join(args.seedOut, template.slug), {
      name: template.name,
      description: template.description,
      styleIds: template.styles,
      layoutHtml: stored.layout_html,
      globalCss: stored.global_css,
      styleVariables: stored.style_variables,
      sections: stored.sections as Record<string, string>,
      sectionCss: stored.section_css as Record<string, string>,
    });
    result.pages = pages;
    result.passed = true;
  } finally {
    await app.close();
  }
}

/** Returns the exit code. */
async function main(): Promise<number> {
  const result: TryResult = {
    passed: false,
    id: null,
    slug: '',
    name: '',
    pages: {},
  };
  const finish = (code: number) => {
    console.log(formatTryResult(result));
    return code;
  };

  const refusal = productionRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    return finish(1);
  }
  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.error(`${parsed.error}\n${USAGE}`);
    return finish(2);
  }

  let cvs: { name: string; data: Record<string, unknown> }[];
  try {
    cvs = parsed.args.cvs.map((cv) => ({
      name: cv.name,
      data: readCvFile(cv.file),
    }));
  } catch (error) {
    console.error(`${errorText(error)}
${USAGE}`);
    return finish(2);
  }

  try {
    await run(parsed.args, cvs, result);
  } catch (error) {
    console.error(`The try failed: ${errorText(error)}`);
    result.passed = false;
  }
  if (!result.passed) {
    result.pages = {};
    try {
      clearStale(parsed.args, result.slug);
    } catch (error) {
      console.error(`Could not clear the old output: ${errorText(error)}`);
    }
  }
  return finish(result.passed ? 0 : 1);
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('Script failed:', errorText(error));
    process.exit(1);
  });
