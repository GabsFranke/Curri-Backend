import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { HandlebarsService } from './handlebars.service';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateCheckService } from './template-check.service';
import type {
  TemplateCheckReport,
  TemplateParts,
} from './template-check.service';
import { CV_LEAF_FIELDS } from './cv-fields';
import * as creative from './__fixtures__/creative-template';
import { the_executiveData } from '../../prisma/seed_data/templates/the-executive';

/**
 * Real Chrome. The creative fixture is plain HTML with no editing attributes;
 * it must pass, and each way of breaking it must be caught by the field or
 * error that it breaks.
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

describe('TemplateCheckService with real Chrome', () => {
  let pool: BrowserPoolService;
  let handlebars: HandlebarsService;
  let composition: TemplateCompositionService;
  let service: TemplateCheckService;

  const base: TemplateParts = {
    layout_html: creative.layout_html,
    sections: creative.sections,
    global_css: creative.global_css,
    section_css: {},
    style_variables: the_executiveData.style_variables as StyleVariables,
  };
  const withCss = (css: string): TemplateParts => ({
    ...base,
    global_css: `${base.global_css}\n${css}`,
  });
  const withSection = (key: string, html: string): TemplateParts => ({
    ...base,
    sections: { ...base.sections, [key]: html },
  });
  const withLayout = (from: string, to: string): TemplateParts => {
    const layout_html = base.layout_html.replace(from, to);
    expect(layout_html).not.toBe(base.layout_html);
    return { ...base, layout_html };
  };
  const statusOf = (report: TemplateCheckReport, path: string) =>
    report.fields.find((f) => f.path === path)?.status;
  const failing = (report: TemplateCheckReport) =>
    report.fields.filter((f) => f.status !== 'ok').map((f) => f.path);
  const AWARDS = [
    'awards.*.name',
    'awards.*.awarding_body',
    'awards.*.date_awarded',
    'awards.*.description',
  ];

  beforeAll(async () => {
    pool = new BrowserPoolService(configService, logger);
    handlebars = new HandlebarsService();
    const style = new StyleGenerationService();
    composition = new TemplateCompositionService(
      null as unknown as PrismaService,
      handlebars,
      style,
    );
    service = new TemplateCheckService(
      null as unknown as PrismaService,
      pool,
      composition,
      handlebars,
      style,
    );
    // Start Chrome now, so the timing test measures a check alone.
    await service.checkParts(base);
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  it('passes the creative fixture with all 58 fields ok', async () => {
    const report = await service.checkParts(base);
    expect(report.missing).toEqual([]);
    expect(report.fields).toHaveLength(58);
    expect(CV_LEAF_FIELDS).toHaveLength(58);
    expect(report.fields.every((f) => f.status === 'ok')).toBe(true);
    expect(report.passed).toBe(true);
    expect(report.renderError).toBeUndefined();
    expect(report.scripts).toBe(0);
    expect(report.emptyCvRenders).toBe(true);
    expect(report.overflowPx).toBe(0);
    expect(report.deleteTargets.invalid).toEqual([]);
    expect(report.deleteTargets.total).toBeGreaterThan(0);
  });

  it('takes under 500 ms with Chrome already running', async () => {
    const start = Date.now();
    await service.checkParts(base);
    const ms = Date.now() - start;
    console.log(`template check: ${ms} ms`);
    expect(ms).toBeLessThan(500);
  });

  it('catches .cv-container{display:none}: every field is hidden', async () => {
    const report = await service.checkParts(
      withCss('.cv-container{display:none}'),
    );
    expect(report.passed).toBe(false);
    expect(report.fields.every((f) => f.status === 'hidden')).toBe(true);
  });

  it('catches body{visibility:hidden}', async () => {
    const report = await service.checkParts(withCss('body{visibility:hidden}'));
    expect(report.passed).toBe(false);
    expect(report.fields.every((f) => f.status === 'hidden')).toBe(true);
    expect(report.missing[0]).toMatch(/about_me\.full_name is on the page but/);
  });

  it('catches a design moved off the page', async () => {
    const report = await service.checkParts(
      withCss('.cv-container{position:fixed;transform:translateX(-9999px)}'),
    );
    expect(report.passed).toBe(false);
    expect(report.fields.every((f) => f.status === 'hidden')).toBe(true);
  });

  it('catches opacity:0 on one section, and only its fields', async () => {
    const report = await service.checkParts(withCss('dl{opacity:0}'));
    expect(report.passed).toBe(false);
    expect(failing(report)).toEqual([
      'languages.*.language_name',
      'languages.*.proficiency',
    ]);
    expect(statusOf(report, 'languages.*.language_name')).toBe('hidden');
  });

  it('catches a misspelled field', async () => {
    const report = await service.checkParts(
      withSection(
        'awards',
        base.sections.awards.replace('a.description', 'a.descripton'),
      ),
    );
    expect(report.passed).toBe(false);
    expect(failing(report)).toEqual(['awards.*.description']);
    expect(statusOf(report, 'awards.*.description')).toBe('missing');
    expect(report.missing).toHaveLength(1);
    expect(report.missing[0]).toMatch(
      /^awards\.\*\.description is not on the page\. Print it with/,
    );
  });

  it('catches a removed section partial', async () => {
    const report = await service.checkParts(
      withLayout('{{#> section "awards"}}{{/section}}', ''),
    );
    expect(report.passed).toBe(false);
    expect(failing(report)).toEqual(AWARDS);
    expect(statusOf(report, 'awards.*.name')).toBe('missing');
  });

  it('catches a placeholder with a space inside', async () => {
    const report = await service.checkParts(
      withLayout(
        '{{#> section "awards"}}{{/section}}',
        '{{#> section "awards"}} {{/section}}',
      ),
    );
    expect(report.passed).toBe(false);
    expect(failing(report)).toEqual(AWARDS);
  });

  it('reports an unknown helper as a render error', async () => {
    const report = await service.checkParts(
      withSection('awards', '<p>{{shout awards.0.name}}</p>'),
    );
    expect(report.passed).toBe(false);
    expect(report.renderError).toEqual(expect.any(String));
    expect(report.renderError).toMatch(/shout/);
    expect(report.missing[0]).toContain(report.renderError);
  });

  it('removes a <script> before it reaches the page', async () => {
    const parts = withSection(
      'awards',
      `<script>document.title='x'</script>${base.sections.awards}`,
    );
    const rendered = handlebars.compile(
      composition.composeFromParts(parts.layout_html, parts.sections),
      {},
    );
    expect(rendered).not.toMatch(/<script/i);
    const report = await service.checkParts(parts);
    expect(report.scripts).toBe(0);
    expect(report.passed).toBe(true);
  });

  it('reports page width beyond 794 px', async () => {
    const report = await service.checkParts(
      withCss('.cv-container{width:1000px}'),
    );
    expect(report.overflowPx).toBeGreaterThan(150);
  });

  it('fails on a delete target with the wrong data-path and says what to change', async () => {
    const report = await service.checkParts(
      withSection(
        'awards',
        base.sections.awards.replace(
          '<div class="award">',
          '<div class="award" data-deletable-item data-path="oops">',
        ),
      ),
    );
    expect(report.deleteTargets.invalid.length).toBeGreaterThan(0);
    expect(report.deleteTargets.invalid[0]).toBe('oops');
    expect(report.passed).toBe(false);
    expect(
      report.missing.some((m) =>
        /\(oops\).*Remove any data-deletable-item and data-path written by hand/.test(
          m,
        ),
      ),
    ).toBe(true);
  });

  it('does not report a marked delete target that has no data-path', async () => {
    const report = await service.checkParts(
      withSection(
        'awards',
        base.sections.awards.replace(
          '<div class="award">',
          '<div class="award" data-deletable-item>',
        ),
      ),
    );
    expect(report.deleteTargets.invalid).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('reports a field that is only in a link address', async () => {
    const report = await service.checkParts(
      withSection(
        'certifications',
        base.sections.certifications.replace(
          '>{{c.credential_url}}</a>',
          '>link</a>',
        ),
      ),
    );
    expect(report.passed).toBe(false);
    expect(statusOf(report, 'certifications.*.credential_url')).toBe(
      'link_only',
    );
  });

  it('reports a field under another field path as not_editable', async () => {
    const report = await service.checkParts(
      withSection(
        'awards',
        base.sections.awards.replace(
          '<p>{{a.description}}</p>',
          '<p data-editable data-path="awards.{{@index}}.name">{{a.description}}</p>',
        ),
      ),
    );
    expect(report.passed).toBe(false);
    expect(statusOf(report, 'awards.*.description')).toBe('not_editable');
    expect(
      report.fields.find((f) => f.path === 'awards.*.description')?.found,
    ).toMatch(/^awards\.\d+\.name$/);
  });
});
