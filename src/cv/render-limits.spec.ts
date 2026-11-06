import * as fs from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import Handlebars from 'handlebars';
import { CssValidationService } from './css-validation.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import {
  HandlebarsService,
  MAX_RENDER_COUNTED_OUTPUT,
  MAX_RENDER_ITERATIONS,
  MAX_RENDER_OUTPUT,
  RenderLimitError,
} from './handlebars.service';
import { StyleGenerationService } from './style-generation.service';
import {
  MAX_COMPOSED_BYTES,
  TemplateCompositionService,
} from './template-composition.service';
import {
  blockDepth,
  findUnsafeHandlebars,
  findUnsafeStyleValues,
  MAX_BLOCK_DEPTH,
  MAX_TEMPLATE_BYTES,
  sanitizeRenderedHtml,
} from './template-safety';
import { TemplatesService } from './templates.service';
import { TemplateWriteService } from './template-write.service';

// Jest cannot interrupt a synchronous loop, so each hostile input here is just
// over a limit, not far over it: a regression fails the test in a moment
// instead of hanging the run.

const handlebars = new HandlebarsService();
/** The built-in `each` and the other built-ins, apart from the shared instance. */
const builtin = Handlebars.create();

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ n: i }));

describe('render budget', () => {
  it('stops nested loops that multiply (12 levels over 3 items)', () => {
    const template =
      '{{#each @root.experience}}'.repeat(12) + 'x' + '{{/each}}'.repeat(12);
    const started = Date.now();
    expect(() =>
      handlebars.compile(template, { experience: items(3) }),
    ).toThrow(RenderLimitError);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('stops a loop over too many items (6,000)', () => {
    const started = Date.now();
    expect(() =>
      handlebars.compile('{{#each experience}}x{{/each}}', {
        experience: items(MAX_RENDER_ITERATIONS + 1000),
      }),
    ).toThrow(RenderLimitError);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('allows a loop at the limit', () => {
    const html = handlebars.compile('{{#each experience}}x{{/each}}', {
      experience: items(MAX_RENDER_ITERATIONS),
    });
    expect(html).toBe('x'.repeat(MAX_RENDER_ITERATIONS));
  });

  it('stops loops whose output adds up past the counted limit', () => {
    // Nested, so each piece is counted at both levels: 9 x 500 KB inside
    const piece = 'a'.repeat(500 * 1024);
    expect(() =>
      handlebars.compile(
        '{{#each a}}{{#each @root.a}}{{this}}{{/each}}{{/each}}',
        {
          a: [piece, piece, piece],
        },
      ),
    ).toThrow(RenderLimitError);
    expect(MAX_RENDER_COUNTED_OUTPUT).toBeLessThan(9 * 500 * 1024);
  });

  it('refuses a page over the raw output limit before sanitizing it (a 2 MB string)', () => {
    const big = 'a'.repeat(2 * 1024 * 1024);
    expect(() => handlebars.compile('<p>{{big}}</p>', { big })).toThrow(
      RenderLimitError,
    );
    expect(MAX_RENDER_OUTPUT).toBeLessThan(big.length);
  });

  it('says in plain words what happened', () => {
    try {
      handlebars.compile('{{#each a}}x{{/each}}', { a: items(6000) });
      throw new Error('expected a RenderLimitError');
    } catch (error) {
      expect(error).toBeInstanceOf(RenderLimitError);
      expect((error as Error).message).toMatch(/does too much work to render/);
    }
  });

  it('starts every compile with a fresh count', () => {
    const template = '{{#each a}}x{{/each}}';
    const data = { a: items(MAX_RENDER_ITERATIONS - 100) };
    for (let i = 0; i < 5; i++) {
      expect(handlebars.compile(template, data).length).toBe(data.a.length);
    }
    expect(() => handlebars.compile(template, { a: items(6000) })).toThrow(
      RenderLimitError,
    );
    expect(handlebars.compile(template, data).length).toBe(data.a.length);
  });

  it('never wraps its own wrapper when the service is built again', () => {
    // Two layers would count each iteration twice and refuse this loop
    new HandlebarsService();
    new HandlebarsService();
    const service = new HandlebarsService();
    const html = service.compile('{{#each a}}x{{/each}}', {
      a: items(MAX_RENDER_ITERATIONS - 1000),
    });
    expect(html.length).toBe(MAX_RENDER_ITERATIONS - 1000);
  });

  it('leaves other users of Handlebars (emails) uncounted', () => {
    const html = Handlebars.compile('{{#each a}}x{{/each}}')({
      a: items(MAX_RENDER_ITERATIONS * 2),
    });
    expect(html.length).toBe(MAX_RENDER_ITERATIONS * 2);
  });

  it('gives a non-block {{each}} the built-in error', () => {
    const reference = () => builtin.compile('{{each a}}')({ a: [1] });
    let expected = '';
    try {
      reference();
    } catch (error) {
      expected = (error as Error).message;
    }
    expect(expected).not.toBe('');
    expect(() => handlebars.compile('{{each a}}', { a: [1] })).toThrow(
      expected,
    );
  });
});

describe('each under the budget gives the built-in result', () => {
  const data = {
    list: [
      { name: 'a', tags: ['x', 'y'] },
      { name: 'b', tags: [] },
      { name: 'c', tags: ['z'] },
    ],
    obj: { one: 1, two: 2, three: 3 },
    empty: [],
    none: null,
    word: 'abc',
    rows: [
      ['p', 'q'],
      ['r', 's'],
    ],
  };
  const templates: Record<string, string> = {
    'plain loop': '{{#each list}}<i>{{name}}</i>{{/each}}',
    'block params':
      '{{#each list as |item idx|}}{{idx}}:{{item.name}};{{/each}}',
    '@index': '{{#each list}}{{@index}}{{name}},{{/each}}',
    '@first and @last':
      '{{#each list}}{{#if @first}}[{{/if}}{{name}}{{#if @last}}]{{/if}}{{/each}}',
    '@../index':
      '{{#each rows}}{{#each this}}{{@../index}}.{{@index}} {{/each}}{{/each}}',
    '@key over an object': '{{#each obj}}{{@key}}={{this}};{{/each}}',
    'an object with @index and @first':
      '{{#each obj}}{{@index}}{{@key}}{{#if @first}}!{{/if}} {{/each}}',
    'else for an empty list': '{{#each empty}}x{{else}}none{{/each}}',
    'else for null': '{{#each none}}x{{else}}none{{/each}}',
    'a string is not iterated': '{{#each word}}x{{else}}no{{/each}}',
    'nested loops with ..':
      '{{#each list}}{{#each tags}}{{../name}}-{{this}} {{/each}}{{/each}}',
    'this and root': '{{#each list}}{{this.name}}/{{@root.word}} {{/each}}',
    'with a helper in the body':
      '{{#each list}}{{#if tags.length}}{{name}}{{/if}}{{/each}}',
  };

  it.each(Object.entries(templates))('%s', (_name, template) => {
    const expected = sanitizeRenderedHtml(builtin.compile(template)(data));
    expect(handlebars.compile(template, data)).toBe(expected);
  });

  it('gives these exact strings', () => {
    expect(handlebars.compile(templates['block params'], data)).toBe(
      '0:a;1:b;2:c;',
    );
    expect(handlebars.compile(templates['@../index'], data)).toBe(
      '0.0 0.1 1.0 1.1 ',
    );
    expect(handlebars.compile(templates['@key over an object'], data)).toBe(
      'one=1;two=2;three=3;',
    );
    expect(handlebars.compile(templates['else for null'], data)).toBe('none');
  });
});

describe('ordered_sections with a large section_order', () => {
  it('finishes quickly for a 1 MB section_order and keeps the order of the first mentions', () => {
    const run =
      '{{#*inline "cv_section_summary"}}[summary]{{/inline}}' +
      '{{#*inline "cv_section_skills"}}[skills]{{/inline}}' +
      '{{#*inline "cv_section_languages"}}[languages]{{/inline}}' +
      '{{#each (ordered_sections "summary,skills,languages")}}{{> (lookup . "partial") ..}}{{/each}}';
    const order = ['skills', 7, null, 'nope'];
    // About 1 MB of JSON, all repeats
    while (JSON.stringify(order).length < 1024 * 1024) {
      order.push('skills', 'summary', 3, 'x');
      for (let i = 0; i < 5000; i++) order.push('skills', 'summary');
    }
    const started = Date.now();
    const html = handlebars.compile(run, { section_order: order });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(html).toBe('[skills][summary][languages]');
  });
});

describe('compiled template cache', () => {
  it('compiles a source once and again after it was pushed out', () => {
    const spy = jest.spyOn(Handlebars, 'compile');
    try {
      const service = new HandlebarsService();
      const source = (i: number) => `<p>cache-test-${i} {{name}}</p>`;
      // 200 sources fill the cache
      for (let i = 0; i < 200; i++) service.compile(source(i), { name: 'a' });
      expect(spy).toHaveBeenCalledTimes(200);

      // A hit compiles nothing and makes that source the newest
      expect(service.compile(source(0), { name: 'b' })).toBe(
        '<p>cache-test-0 b</p>',
      );
      expect(spy).toHaveBeenCalledTimes(200);

      // A new source pushes out the oldest, which is now source 1
      service.compile(source(200), { name: 'a' });
      expect(spy).toHaveBeenCalledTimes(201);
      service.compile(source(0), { name: 'a' });
      expect(spy).toHaveBeenCalledTimes(201);
      service.compile(source(1), { name: 'a' });
      expect(spy).toHaveBeenCalledTimes(202);
    } finally {
      spy.mockRestore();
    }
  });

  it('renders the same twice with inline partials and different data', () => {
    const template =
      '{{#*inline "cv_section_summary"}}[{{name}}]{{/inline}}' +
      '{{#each (ordered_sections "summary")}}{{> (lookup . "partial") ..}}{{/each}}';
    expect(handlebars.compile(template, { name: 'one' })).toBe('[one]');
    expect(handlebars.compile(template, { name: 'two' })).toBe('[two]');
  });
});

describe('seed templates under the budget', () => {
  const templatesDir = path.join(
    __dirname,
    '..',
    '..',
    'prisma',
    'seed_data',
    'templates',
  );
  const seedKeys = fs
    .readdirSync(templatesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => fs.existsSync(path.join(templatesDir, name, 'index.ts')));

  // 10 jobs of 8 bullets each
  const longCv = {
    ...DEFAULT_PLACEHOLDER_DATA,
    experience: Array.from({ length: 10 }, (_, job) => ({
      id: `exp-${job}`,
      job_title: `Engineer ${job}`,
      company_name: `Company ${job}`,
      location: 'Remote',
      start_date: '2015-01-01',
      end_date: '2016-01-01',
      description: 'Built and ran services. '.repeat(10),
      highlights: Array.from(
        { length: 8 },
        (_, bullet) =>
          `Delivered result number ${bullet} for job ${job}, with measurable impact on the team and its customers.`,
      ),
    })),
  };

  it('finds the seeds', () => {
    expect(seedKeys.length).toBe(12);
  });

  it.each(seedKeys)('%s renders a normal and a long CV', async (seedKey) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(templatesDir, seedKey, 'index.ts')) as Record<
      string,
      { sections: Record<string, string> }
    >;
    const seed = Object.values(mod).find((v) => v && v.sections);
    const prisma = {
      template: {
        findUnique: jest.fn().mockResolvedValue({ id: seedKey, ...seed }),
      },
    };
    const composition = new TemplateCompositionService(
      prisma as never,
      handlebars,
      new StyleGenerationService(),
    );
    const composed = await composition.composeTemplate(seedKey);
    expect(Buffer.byteLength(composed.html)).toBeLessThan(MAX_COMPOSED_BYTES);

    const normal = handlebars.compile(composed.html, DEFAULT_PLACEHOLDER_DATA);
    const long = handlebars.compile(composed.html, longCv);
    expect(normal.length).toBeGreaterThan(500);
    expect(long.length).toBeGreaterThan(normal.length);
  });
});

describe('composed template cache', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 't1',
    layout_html: '<main>{{#> section "summary"}}{{/section}}</main>',
    sections: { summary: '<p>{{summary}}</p>' },
    global_css: '',
    section_css: {},
    style_variables: { typography: {}, colors: {}, layout: {} },
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  });

  const build = (rows: (id: string) => Record<string, unknown> | null) => {
    const prisma = {
      template: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(rows(where.id)),
        ),
      },
    };
    const service = new TemplateCompositionService(
      prisma as never,
      handlebars,
      new StyleGenerationService(),
    );
    const composeFromParts = jest.spyOn(service, 'composeFromParts');
    return { service, prisma, composeFromParts };
  };

  it('answers a repeat from the cache, but still reads the row', async () => {
    const { service, prisma, composeFromParts } = build(() => row());
    const first = await service.composeTemplate('t1');
    const second = await service.composeTemplate('t1');

    expect(second).toBe(first);
    expect(composeFromParts).toHaveBeenCalledTimes(1);
    expect(prisma.template.findUnique).toHaveBeenCalledTimes(2);
  });

  it('composes again when updated_at changes, so a save is never served stale', async () => {
    let current = row();
    const { service, composeFromParts } = build(() => current);
    const before = await service.composeTemplate('t1');

    current = row({
      sections: { summary: '<h2>{{summary}}</h2>' },
      updated_at: new Date('2026-01-01T00:00:01Z'),
    });
    const after = await service.composeTemplate('t1');

    expect(composeFromParts).toHaveBeenCalledTimes(2);
    expect(before.html).toContain('<p');
    expect(after.html).toContain('<h2');
    expect(after.html).not.toContain('<p');
  });

  it('does not cache a row without a Date updated_at', async () => {
    const { service, composeFromParts } = build(() =>
      row({ updated_at: undefined }),
    );
    await service.composeTemplate('t1');
    await service.composeTemplate('t1');
    expect(composeFromParts).toHaveBeenCalledTimes(2);
  });

  it('keeps 200 templates, then drops the least recently used', async () => {
    const { service, composeFromParts } = build((id) => row({ id }));
    for (let i = 0; i < 200; i++) await service.composeTemplate(`t${i}`);
    expect(composeFromParts).toHaveBeenCalledTimes(200);

    // t0 is used again, so t1 is now the oldest
    await service.composeTemplate('t0');
    expect(composeFromParts).toHaveBeenCalledTimes(200);
    await service.composeTemplate('t200');
    expect(composeFromParts).toHaveBeenCalledTimes(201);

    await service.composeTemplate('t0');
    expect(composeFromParts).toHaveBeenCalledTimes(201);
    await service.composeTemplate('t1');
    expect(composeFromParts).toHaveBeenCalledTimes(202);
  });
});

describe('composed size limit', () => {
  // A small layout that places a 100 KB section 200 times
  const bigSection = `<p>{{summary}}</p><!-- ${'x'.repeat(100 * 1024)} -->`;
  const placeholder = '<div>{{#> section "summary"}}{{/section}}</div>';
  const repeated = placeholder.repeat(200);

  it('refuses a stored row over the limit at compose, with the render failure code', async () => {
    const prisma = {
      template: {
        findUnique: jest.fn().mockResolvedValue({
          id: 't1',
          layout_html: repeated,
          sections: { summary: bigSection },
          global_css: '',
          section_css: {},
          style_variables: {},
          updated_at: new Date(),
        }),
      },
    };
    const service = new TemplateCompositionService(
      prisma as never,
      handlebars,
      new StyleGenerationService(),
    );
    const failure = await service.composeTemplate('t1').catch((e) => e);

    expect(failure).toBeInstanceOf(UnprocessableEntityException);
    expect(
      (failure as UnprocessableEntityException).getResponse(),
    ).toMatchObject({ code: 'TEMPLATE_RENDER_FAILED' });
    expect((failure as Error).message).toMatch(/KB, over the 256 KB limit/);
  });

  it('lets TemplatesService.composeTemplate pass that refusal on instead of a generic 400', async () => {
    const refusal = new UnprocessableEntityException({
      message: 'too big',
      code: 'TEMPLATE_RENDER_FAILED',
    });
    const logger = { log: jest.fn(), error: jest.fn() };
    const templates = new TemplatesService(
      {} as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      { composeTemplate: jest.fn().mockRejectedValue(refusal) } as never,
      {} as never,
      {} as never,
    );
    await expect(templates.composeTemplate('t1')).rejects.toBe(refusal);
  });

  describe('at write', () => {
    const write = (
      layout: string,
      sections: Record<string, string>,
      file: string,
      content: string,
    ) => {
      const prisma = {
        template: {
          findUnique: jest.fn().mockResolvedValue({
            auth0_user_id: 'u1',
            is_public: false,
            layout_html: layout,
            sections,
            global_css: '',
            section_css: {},
            style_variables: { typography: {}, colors: {}, layout: {} },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        $executeRaw: jest.fn().mockResolvedValue(1),
        $transaction: jest.fn(),
      };
      prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
        run(prisma),
      );
      const service = new TemplateWriteService(
        prisma as never,
        { validateLayout: () => ({ isValid: true, errors: [] }) } as never,
        {} as never,
        new StyleGenerationService(),
        { scheduleTemplateThumbnailGeneration: jest.fn() } as never,
        { checkAndStore: jest.fn() } as never,
        { warn: jest.fn(), log: jest.fn(), error: jest.fn() } as never,
        new TemplateCompositionService(
          null as never,
          null as never,
          null as never,
        ),
      );
      return { prisma, result: service.writeFile('t1', 'u1', file, content) };
    };

    it('refuses a layout that places a 100 KB section 200 times, and tells the author what to do', async () => {
      expect(Buffer.byteLength(repeated)).toBeLessThan(MAX_TEMPLATE_BYTES);
      const { prisma, result } = write(
        '<div></div>',
        { summary: bigSection },
        'layout.hbs',
        repeated,
      );
      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        /compose to \d+ KB once each section is placed, over the 256 KB limit. Place large sections fewer times/,
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('refuses a section save that makes the layout compose too big', async () => {
      const { prisma, result } = write(
        repeated,
        { summary: '<p>{{summary}}</p>' },
        'sections/summary.hbs',
        bigSection,
      );
      await expect(result).rejects.toThrow(/over the 256 KB limit/);
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('saves a layout that composes under the limit', async () => {
      const { prisma, result } = write(
        '<div></div>',
        { summary: '<p>{{summary}}</p>' },
        'layout.hbs',
        placeholder.repeat(20),
      );
      await result;
      expect(prisma.template.update).toHaveBeenCalled();
    });
  });
});

describe('long names', () => {
  const css = new CssValidationService(new StyleGenerationService());
  const suggest = (name: string, allowed: string[]) =>
    (
      css as unknown as {
        suggestSimilarVariables: (n: string, a: Set<string>) => string[];
      }
    ).suggestSimilarVariables(name, new Set(allowed));

  it('suggests for names up to 64 characters', () => {
    const name = 'a'.repeat(64);
    expect(suggest(name, [name])).toEqual([`Use var(--${name}) instead`]);
  });

  it('gives no suggestion when either name is over 64 characters', () => {
    const long = 'a'.repeat(65);
    expect(suggest(long, [long, 'colors-primary'])).toEqual([]);
    expect(suggest('colors-primary', [long])).toEqual([]);
  });

  it('refuses a style key over 64 characters and does not echo all of it', () => {
    const key = 'k'.repeat(65);
    const problems = findUnsafeStyleValues({ colors: { [key]: '#fff' } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      /is 65 characters long: a key may have at most 64/,
    );
    expect(problems[0].length).toBeLessThan(200);
    expect(
      findUnsafeStyleValues({ colors: { ['k'.repeat(64)]: '#fff' } }),
    ).toEqual([]);
  });

  describe('style_variables size on create and update', () => {
    const huge = { colors: { note: 'x'.repeat(MAX_TEMPLATE_BYTES) } };
    const build = () => {
      const logger = { log: jest.fn(), debug: jest.fn(), error: jest.fn() };
      const style = {
        isValidStyleVariables: jest.fn().mockReturnValue(true),
      };
      const prisma = { template: { findFirst: jest.fn() } };
      return new TemplatesService(
        prisma as never,
        {} as never,
        style as never,
        logger as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
    };

    it('refuses them on create', async () => {
      await expect(
        build().createTemplate('u1', {
          name: 'n',
          style_variables: huge,
        } as never),
      ).rejects.toThrow(/style variables are \d+ KB, over the 200 KB limit/);
    });

    it('refuses them on update', async () => {
      await expect(
        build().updateTemplate('t1', 'u1', { style_variables: huge } as never),
      ).rejects.toThrow(BadRequestException);
    });
  });
});

describe('block nesting', () => {
  const nested = (depth: number) =>
    '{{#if a}}'.repeat(depth) + 'x' + '{{/if}}'.repeat(depth);

  it('reads the depth from the text, however the blocks are written', () => {
    expect(blockDepth('<p>{{a}}</p>')).toBe(0);
    expect(blockDepth(nested(3))).toBe(3);
    expect(blockDepth('{{#if a}}{{/if}}{{#if b}}{{/if}}')).toBe(1);
    expect(blockDepth('{{~#if a}}{{#each b}}{{/each}}{{~/if}}')).toBe(2);
    expect(blockDepth('{{^a}}{{^b}}{{/b}}{{/a}}')).toBe(2);
    expect(blockDepth('{{#if a}}x{{^}}y{{/if}}')).toBe(1);
  });

  it('refuses a source nested deeper than the limit, without parsing it', () => {
    const parse = jest.spyOn(Handlebars, 'parse');
    const problems = findUnsafeHandlebars(nested(MAX_BLOCK_DEPTH + 1));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(String(MAX_BLOCK_DEPTH));
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it('lets through a source at the limit', () => {
    expect(findUnsafeHandlebars(nested(MAX_BLOCK_DEPTH))).toEqual([]);
  });

  it('leaves every seed well under the limit', () => {
    const dir = path.join(__dirname, '../../prisma/seed_data/templates');
    const sources = fs.readdirSync(dir).flatMap((name) =>
      fs
        .readFileSync(path.join(dir, name, 'index.ts'), 'utf8')
        .split('`')
        .filter((part) => part.includes('{{')),
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(blockDepth(source)).toBeLessThan(MAX_BLOCK_DEPTH / 2);
    }
  });
});

describe('plain values under the budget', () => {
  const service = new HandlebarsService();
  const source = '<p>{{summary}}</p>'.repeat(500);

  it('refuses many values over a huge string that is costly to escape', () => {
    const summary = '&'.repeat(512 * 1024);
    expect(() => service.compile(source, { summary })).toThrow(
      RenderLimitError,
    );
  });

  it('still escapes values, and renders a normal amount of them', () => {
    expect(service.compile('<p>{{a}}</p>', { a: 'x & y' })).toBe(
      '<p>x &amp; y</p>',
    );
    const html = service.compile(source, { summary: 'A short summary.' });
    expect(html.match(/A short summary\./g)).toHaveLength(500);
  });

  it('leaves other users of Handlebars alone', () => {
    const big = 'x'.repeat(3 * 1024 * 1024);
    const render = Handlebars.compile('{{a}}{{a}}');
    expect(render({ a: big })).toHaveLength(big.length * 2);
  });
});
