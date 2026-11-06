import Handlebars from 'handlebars';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import { BrowserPoolService } from './browser-pool.service';
import { bindTemplateSource } from './template-binder';

/**
 * Real Chrome. A loop whose item has several roots gets a wrapper element.
 * The wrapper must not move anything: every element of the author's design
 * keeps its box, in a paragraph, a block, a flex row, a grid and an SVG.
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

describe('the loop item wrapper in real Chrome', () => {
  let pool: BrowserPoolService;

  beforeAll(() => {
    pool = new BrowserPoolService(configService, logger);
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  /** The box of every element the author wrote, and the text of the page. */
  const layoutOf = (html: string) =>
    pool.withPage(async (page) => {
      await page.setContent(
        `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px/20px sans-serif;width:400px}b,i,strong,.k{margin:0 2px}</style>${html}`,
        { waitUntil: 'load' },
      );
      return page.evaluate(() => {
        const boxes: {
          tag: string;
          x: number;
          y: number;
          w: number;
          h: number;
        }[] = [];
        const wrappers: string[] = [];
        for (const el of Array.from(document.body.querySelectorAll('*'))) {
          const names = el.getAttributeNames().sort().join(' ');
          if (
            names.includes('data-deletable-item') &&
            el.getAttribute('style') === 'display:contents'
          ) {
            wrappers.push(getComputedStyle(el).display);
            continue;
          }
          // The span the binder puts round a value beside other text
          if (el.tagName === 'SPAN' && names === 'data-editable data-path')
            continue;
          const r = el.getBoundingClientRect();
          boxes.push({
            tag: el.tagName,
            x: Math.round(r.x * 100) / 100,
            y: Math.round(r.y * 100) / 100,
            w: Math.round(r.width * 100) / 100,
            h: Math.round(r.height * 100) / 100,
          });
        }
        return { boxes, wrappers, text: document.body.innerText };
      });
    });

  const cases: Record<string, { source: string; data: object }> = {
    'inline in a paragraph (span wrapper)': {
      source:
        '<p>Skills: {{#each tags}}<b>{{this.n}}</b>, {{/each}} and more.</p>',
      data: { tags: [{ n: 'one' }, { n: 'two' }, { n: 'three' }] },
    },
    'two roots in a block': {
      source:
        '<div>{{#each langs}}<strong>{{n}}</strong> ({{p}}) {{/each}}</div>',
      data: {
        langs: [
          { n: 'English', p: 'C2' },
          { n: 'German', p: 'B1' },
        ],
      },
    },
    'an inline list in a div, ending in a separator': {
      source:
        '<div>{{#each t}}<span class="k">{{n}}</span>{{#unless @last}}, {{/unless}}{{/each}}</div>',
      data: { t: [{ n: 'TypeScript' }, { n: 'Go' }, { n: 'SQL' }] },
    },
    'a flex row with a gap': {
      source:
        '<div style="display:flex;gap:10px">{{#each a}}<b>{{x}}</b><i>{{y}}</i>{{/each}}</div>',
      data: {
        a: [
          { x: 'a', y: 'b' },
          { x: 'cc', y: 'dd' },
        ],
      },
    },
    'a grid with two columns': {
      source:
        '<div style="display:grid;grid-template-columns:1fr 2fr">{{#each a}}<b>{{x}}</b><i>{{y}}</i>{{/each}}</div>',
      data: {
        a: [
          { x: 'a', y: 'b' },
          { x: 'cc', y: 'dd' },
          { x: 'e', y: 'f' },
        ],
      },
    },
    'a definition list': {
      source: '<dl>{{#each a}}<dt>{{x}}</dt><dd>{{y}}</dd>{{/each}}</dl>',
      data: {
        a: [
          { x: 'a', y: 'b' },
          { x: 'cc', y: 'dd' },
        ],
      },
    },
    'an SVG (g wrapper)': {
      source:
        '<svg width="200" height="60">{{#each a}}<circle cx="{{x}}" cy="20" r="10"></circle><rect x="{{x}}" y="35" width="10" height="10"></rect>{{/each}}</svg>',
      data: { a: [{ x: 20 }, { x: 60 }, { x: 100 }] },
    },
  };

  it.each(Object.entries(cases))(
    'keeps every box of the design: %s',
    async (_name, { source, data }) => {
      const bound = bindTemplateSource(source);
      expect(bound).toContain('data-deletable-item');
      expect(bound).toContain('style="display:contents"');

      const before = await layoutOf(Handlebars.compile(source)(data));
      const after = await layoutOf(Handlebars.compile(bound)(data));

      // Text split by a value span can shift by a hundredth of a pixel
      expect(after.boxes).toHaveLength(before.boxes.length);
      after.boxes.forEach((box, i) => {
        expect(box.tag).toBe(before.boxes[i].tag);
        for (const side of ['x', 'y', 'w', 'h'] as const) {
          expect(Math.abs(box[side] - before.boxes[i][side])).toBeLessThan(0.5);
        }
      });
      expect(after.text).toBe(before.text);
      expect(before.wrappers).toHaveLength(0);
      // One wrapper per item, each of them laying out as no box at all
      expect(after.wrappers.length).toBeGreaterThan(0);
      for (const display of after.wrappers) expect(display).toBe('contents');
    },
  );
});
