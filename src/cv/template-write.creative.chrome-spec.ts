import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { CssValidationService } from './css-validation.service';
import { HandlebarsService } from './handlebars.service';
import { LayoutValidationService } from './layout-validation.service';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from './style-generation.service';
import { TemplateCheckService } from './template-check.service';
import type { TemplateParts } from './template-check.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateWriteService } from './template-write.service';
import { CV_LEAF_FIELDS } from './cv-fields';
import * as creative from './__fixtures__/creative-template';
import { the_executiveData } from '../../prisma/seed_data/templates/the-executive';

/**
 * Real Chrome. The creative fixture, plain HTML and CSS with no editing
 * attributes, is saved file by file through the write service. Saving gives no
 * errors, only warnings, and the check passes every field of what was stored.
 */

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;
const logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

describe('creative template saved through TemplateWriteService', () => {
  let pool: BrowserPoolService;
  let check: TemplateCheckService;
  let write: TemplateWriteService;
  let row: Record<string, unknown>;

  beforeAll(() => {
    pool = new BrowserPoolService(configService, logger);
    const handlebars = new HandlebarsService();
    const style = new StyleGenerationService();
    const composition = new TemplateCompositionService(
      null as unknown as PrismaService,
      handlebars,
      style,
    );
    check = new TemplateCheckService(
      null as unknown as PrismaService,
      pool,
      composition,
      handlebars,
      style,
    );
    row = {
      auth0_user_id: 'user-1',
      is_public: false,
      layout_html: '',
      sections: {},
      global_css: '',
      section_css: {},
      style_variables: the_executiveData.style_variables,
    };
    const tx = {
      template: {
        findUnique: () => Promise.resolve(row),
        update: ({ data }: { data: Record<string, unknown> }) => {
          row = { ...row, ...data };
          return Promise.resolve(row);
        },
      },
      $executeRaw: () => Promise.resolve(1),
    };
    const prisma = {
      ...tx,
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    };
    write = new TemplateWriteService(
      prisma as unknown as PrismaService,
      new LayoutValidationService(),
      new CssValidationService(style),
      style,
      { scheduleTemplateThumbnailGeneration: () => undefined } as never,
      {} as never,
      logger,
      composition,
    );
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  it('saves every file with no error, and the check passes 58 of 58 fields', async () => {
    const warnings: string[] = [];
    const files: [string, string][] = [
      ['layout.hbs', creative.layout_html],
      ...Object.entries(creative.sections).map(
        ([key, html]): [string, string] => [`sections/${key}.hbs`, html],
      ),
      ['styles.css', creative.global_css],
    ];
    for (const [file, content] of files) {
      const result = await write.writeFile('tpl-1', 'user-1', file, content);
      warnings.push(...result.warnings);
    }

    // Hardcoded colors and sizes are warnings the style panel explains
    expect(warnings.some((w) => /hardcoded color/.test(w))).toBe(true);
    expect(warnings.some((w) => /style panel cannot control/.test(w))).toBe(
      true,
    );

    const parts: TemplateParts = {
      layout_html: row.layout_html as string,
      sections: row.sections as Record<string, string>,
      global_css: row.global_css as string,
      section_css: row.section_css as Record<string, string>,
      style_variables: row.style_variables as StyleVariables,
    };
    expect(parts.global_css).toBe(creative.global_css);
    expect(Object.keys(parts.sections)).toHaveLength(
      Object.keys(creative.sections).length,
    );

    const report = await check.checkParts(parts);
    expect(report.missing).toEqual([]);
    expect(CV_LEAF_FIELDS).toHaveLength(58);
    expect(report.fields).toHaveLength(58);
    expect(report.fields.filter((f) => f.status === 'ok')).toHaveLength(58);
    expect(report.passed).toBe(true);
  });
});
