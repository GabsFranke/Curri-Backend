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

  it('takes under a second with Chrome already running', async () => {
    const start = Date.now();
    await service.checkParts(base);
    const ms = Date.now() - start;
    console.log(`template check: ${ms} ms`);
    // About 150 ms alone, for two passes (screen and print). The margin is for a
    // busy CI runner: this catches a real slowdown, not a noisy neighbour.
    expect(ms).toBeLessThan(1000);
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

  describe('fields that are in the page but cut off or covered', () => {
    const LANGUAGES = ['languages.*.language_name', 'languages.*.proficiency'];
    const languagesWith = (html: string) =>
      withSection(
        'languages',
        `<section><h2>{{section_metadata.languages.title}}</h2>${html}</section>`,
      );
    const withBoth = (html: string, css: string): TemplateParts => ({
      ...withSection('languages', html),
      global_css: `${base.global_css}
${css}`,
    });
    const LIST =
      '{{#each languages as |l i|}}<dt>{{l.language_name}}</dt><dd>{{l.proficiency}}</dd>{{/each}}';

    it.each([
      ['height:0 with overflow hidden', 'dl{height:0;overflow:hidden}'],
      ['max-height:0 with overflow hidden', 'dl{max-height:0;overflow:hidden}'],
      ['clip-path:inset(100%)', 'dl{clip-path:inset(100%)}'],
      ['content-visibility:hidden', 'dl{content-visibility:hidden}'],
      ['color:transparent', 'dl{color:transparent}'],
      [
        '-webkit-text-fill-color:transparent',
        'dl{-webkit-text-fill-color:transparent}',
      ],
      ['display:none in print only', '@media print{dl{display:none}}'],
    ])('catches %s', async (_name, css) => {
      const report = await service.checkParts(withCss(css));
      expect(report.passed).toBe(false);
      expect(failing(report)).toEqual(LANGUAGES);
      expect(statusOf(report, LANGUAGES[0])).toBe('hidden');
    });

    it('catches a closed <details>', async () => {
      const report = await service.checkParts(
        languagesWith(
          `<details><summary>Languages</summary><dl>${LIST}</dl></details>`,
        ),
      );
      expect(report.passed).toBe(false);
      expect(failing(report)).toEqual(LANGUAGES);
    });

    it('catches an opaque element laid over the fields', async () => {
      const report = await service.checkParts(
        withSection(
          'languages',
          `<section style="position:relative"><dl>${LIST}</dl><div style="position:absolute;inset:0;background:#fff"></div></section>`,
        ),
      );
      expect(report.passed).toBe(false);
      expect(failing(report)).toEqual(LANGUAGES);
    });

    it('catches a fixed-height page that cuts the content off', async () => {
      const report = await service.checkParts(
        withCss('.cv-container{height:200px;overflow:hidden}'),
      );
      expect(report.passed).toBe(false);
      expect(statusOf(report, 'experience.*.job_title')).toBe('hidden');
      expect(statusOf(report, 'languages.*.language_name')).toBe('hidden');
      expect(statusOf(report, 'about_me.full_name')).toBe('ok');
    });

    it('still passes what shows: gradient text, a click-through overlay, a decoration beside the text and a display:contents wrapper', async () => {
      const report = await service.checkParts(
        withBoth(
          `<section style="position:relative"><dl>{{#each languages as |l i|}}<dt class="g">{{l.language_name}}</dt><dd><span style="display:contents">{{l.proficiency}}</span></dd>{{/each}}</dl><div class="ov"></div><div class="bar"></div></section>`,
          '.g{background:linear-gradient(90deg,#c00,#00c);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}.ov{position:absolute;inset:0;background:rgba(255,255,255,.5);pointer-events:none}.bar{position:absolute;right:0;top:0;width:6px;height:100%;background:#c00}',
        ),
      );
      expect(failing(report)).toEqual([]);
    });

    const LIST_CELLS = `<dl>${LIST}</dl>`;
    const IMAGE =
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const FILL = 'position:absolute;inset:0;width:100%;height:100%';

    it.each([
      [
        'a transparent stretched link',
        withSection(
          'languages',
          `<section style="position:relative">${LIST_CELLS}<a href="#" style="${FILL}"></a></section>`,
        ),
      ],
      [
        'a translucent overlay element',
        withSection(
          'languages',
          `<section style="position:relative">${LIST_CELLS}<div style="${FILL};background:rgba(255,255,255,.6)"></div></section>`,
        ),
      ],
      [
        'a translucent texture in ::after over the whole page',
        withCss(
          '.cv-container{position:relative}.cv-container::after{content:"";position:absolute;inset:0;background:rgba(0,0,0,.03)}',
        ),
      ],
      [
        'a transparent stretched link in ::after on a card',
        withBoth(
          `<section class="lang-card">${LIST_CELLS}</section>`,
          '.lang-card{position:relative}.lang-card::after{content:"";position:absolute;inset:0}',
        ),
      ],
    ])('passes %s, since the text stays readable', async (_name, parts) => {
      const report = await service.checkParts(parts);
      expect(failing(report)).toEqual([]);
    });

    it('still reports a photo that a click-taking layer lies over', async () => {
      const report = await service.checkParts(
        withCss(
          '.cv-container{position:relative}.cv-container::after{content:"";position:absolute;inset:0;background:rgba(0,0,0,.03)}',
        ),
      );
      expect(failing(report)).toEqual([]);
      expect(report.photo).toBe('covered');
    });

    it.each([
      [
        'an opaque ::after overlay',
        withBoth(
          `<section class="lang-card">${LIST_CELLS}</section>`,
          '.lang-card{position:relative}.lang-card::after{content:"";position:absolute;inset:0;background:#fff}',
        ),
      ],
      [
        'an opaque element overlay',
        withSection(
          'languages',
          `<section style="position:relative">${LIST_CELLS}<div style="${FILL};background:#fff"></div></section>`,
        ),
      ],
      [
        'an overlay holding an image',
        withSection(
          'languages',
          `<section style="position:relative">${LIST_CELLS}<div style="${FILL}"><img src="${IMAGE}" style="${FILL}"></div></section>`,
        ),
      ],
      [
        'an overlay with a background image',
        withBoth(
          `<section style="position:relative">${LIST_CELLS}<div class="imgov"></div></section>`,
          `.imgov{${FILL};background:url(${IMAGE}) center/cover}`,
        ),
      ],
    ])('catches %s', async (_name, parts) => {
      const report = await service.checkParts(parts);
      expect(report.passed).toBe(false);
      expect(failing(report)).toEqual(LANGUAGES);
    });

    it('catches a photo that an opaque layer or a fixed height hides', async () => {
      const overlay = await service.checkParts(
        withCss(
          '.hero{position:relative}.hero::after{content:"";position:absolute;inset:0;background:#fff}',
        ),
      );
      expect(overlay.photo).toBe('covered');
      const clipped = await service.checkParts(
        withCss('.cv-container{height:60px;overflow:hidden}'),
      );
      expect(clipped.photo).toBe('covered');
    });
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
        /\(oops\).*data-deletable-item or data-path of its own \(remove it\)/.test(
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
