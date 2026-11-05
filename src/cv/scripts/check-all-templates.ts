import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from '../../database/database.module';
import { PrismaService } from '../../database/prisma.service';
import { LoggerModule } from '../../logger/logger.module';
import { BrowserPoolService } from '../browser-pool.service';
import { HandlebarsService } from '../handlebars.service';
import { StyleGenerationService } from '../style-generation.service';
import { TemplateCompositionService } from '../template-composition.service';
import { TemplateCheckService } from '../template-check.service';
import {
  exitCodeFor,
  formatRow,
  summarize,
} from './check-all-templates.summary';
import type { CheckRow } from './check-all-templates.summary';

// Only what the check needs, never AppModule: this runs against production data,
// and the full app would also start its schedulers and background jobs.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    LoggerModule,
  ],
  providers: [
    BrowserPoolService,
    HandlebarsService,
    StyleGenerationService,
    TemplateCompositionService,
    TemplateCheckService,
  ],
})
class CheckAllTemplatesModule {}

/**
 * Runs the template check on every stored template and prints one line each,
 * then a summary. The output holds ids and CV field names only: no owner,
 * template name, CV data or markup, so it is safe to paste.
 *
 * READ-ONLY BY DEFAULT: nothing is written to the database. Only with --save
 * is each report stored on its template (check_report and checked_at;
 * updated_at does not move).
 *
 * Usage:
 *   npm run check:all-templates              # read-only
 *   npm run check:all-templates -- --save    # also store the results
 *
 * It uses the database in DATABASE_URL.
 */

const BATCH_SIZE = 20;

/** Returns the exit code. */
async function main(): Promise<number> {
  const save = process.argv.includes('--save');
  const app = await NestFactory.createApplicationContext(
    CheckAllTemplatesModule,
    {
      logger: ['error', 'warn'],
    },
  );
  const prisma = app.get(PrismaService);
  const check = app.get(TemplateCheckService);
  const rows: CheckRow[] = [];

  try {
    console.log(
      save
        ? 'Checking all templates and SAVING the results.'
        : 'Checking all templates. Read-only: nothing is written.',
    );
    let after: string | undefined;
    for (;;) {
      const batch = await prisma.template.findMany({
        select: { id: true, seed_key: true, is_public: true },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      if (batch.length === 0) break;
      for (const t of batch) {
        const row: CheckRow = {
          id: t.id,
          seeded: t.seed_key !== null,
          isPublic: t.is_public,
        };
        try {
          row.report = await check.checkTemplate(t.id);
          if (save) await check.storeReport(t.id, row.report);
        } catch (error) {
          row.report = undefined;
          row.checkError = (
            error instanceof Error ? error.message : String(error)
          ).split('\n')[0];
        }
        rows.push(row);
        console.log(formatRow(row));
      }
      after = batch[batch.length - 1].id;
    }
    console.log(`\n${summarize(rows)}`);
    return exitCodeFor(rows);
  } finally {
    await app.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(
      'Script failed:',
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
