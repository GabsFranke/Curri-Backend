import * as fs from 'fs';
import * as path from 'path';
import Handlebars from 'handlebars';
import { Parser } from 'htmlparser2';
import { HandlebarsService } from './handlebars.service';
import { TemplateCompositionService } from './template-composition.service';
import { StyleGenerationService } from './style-generation.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import {
  findUnsafeCss,
  findUnsafeHandlebars,
  findUnsafeMarkup,
  sanitizeRenderedHtml,
} from './template-safety';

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

/** Wrappers the sanitizer is allowed to drop, and what they hold. */
const WRAPPERS = new Set(['html', 'head', 'body', 'meta', 'title']);

/**
 * Elements, attributes and text of a document, in order. Ignores the doctype,
 * comments, the wrappers and target/rel on links, which are the changes the
 * sanitizer is meant to make.
 */
function signature(html: string): string[] {
  const out: string[] = [];
  let text = '';
  let titleDepth = 0;
  const flush = () => {
    const collapsed = text.replace(/\s+/g, ' ').trim();
    if (collapsed) out.push(`text:${collapsed}`);
    text = '';
  };

  const parser = new Parser(
    {
      onopentag(name: string, attribs: Record<string, string>) {
        if (name === 'title') titleDepth++;
        if (WRAPPERS.has(name)) return;
        flush();
        const attrs = Object.entries(attribs)
          .filter(
            ([key]) => !(name === 'a' && (key === 'target' || key === 'rel')),
          )
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, value]) => `${key}=${JSON.stringify(value)}`);
        out.push(`<${name} ${attrs.join(' ')}>`);
      },
      onclosetag(name: string) {
        if (name === 'title') titleDepth--;
      },
      ontext(data: string) {
        if (titleDepth === 0) text += data;
      },
    },
    { decodeEntities: true, xmlMode: false },
  );
  parser.write(html);
  parser.end();
  flush();
  return out;
}

describe('Seed templates survive the render sanitizer', () => {
  // Registers the Handlebars helpers on the shared Handlebars instance
  const handlebarsService = new HandlebarsService();

  it('finds seed templates', () => {
    expect(seedKeys.length).toBeGreaterThanOrEqual(12);
  });

  describe.each(seedKeys)('%s', (seedKey) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(templatesDir, seedKey, 'index.ts')) as Record<
      string,
      {
        layout_html: string;
        sections: Record<string, string>;
        global_css: string;
        section_css: Record<string, string>;
        style_variables: unknown;
      }
    >;
    const seed = Object.values(mod).find((v) => v && v.sections);

    let raw = '';
    let sanitized = '';

    beforeAll(async () => {
      const prisma = {
        template: {
          findUnique: jest.fn().mockResolvedValue({ id: seedKey, ...seed }),
        },
      };
      const composition = new TemplateCompositionService(
        prisma as never,
        handlebarsService,
        new StyleGenerationService(),
      );
      const composed = await composition.composeTemplate(seedKey);
      raw = Handlebars.compile(composed.html)(DEFAULT_PLACEHOLDER_DATA);
      sanitized = sanitizeRenderedHtml(raw);
    });

    it('renders something', () => {
      expect(raw.length).toBeGreaterThan(500);
    });

    it('loses no element, attribute or text', () => {
      expect(signature(raw).length).toBeGreaterThan(100);
      expect(signature(sanitized)).toEqual(signature(raw));
    });

    it('keeps the editor markers', () => {
      expect(sanitized).toContain('data-editable');
      expect(sanitized).toContain('data-path=');
      expect(sanitized).toContain('data-deletable-item');
      expect(sanitized).toContain('cv-container');
    });

    it('has sections and layout that pass the Handlebars and markup checks', () => {
      const sources = [
        seed?.layout_html ?? '',
        ...Object.values(seed?.sections ?? {}),
      ];
      expect(sources.length).toBeGreaterThan(1);
      expect(sources.flatMap((src) => findUnsafeHandlebars(src))).toEqual([]);
      expect(sources.flatMap((src) => findUnsafeMarkup(src))).toEqual([]);
    });

    it('has CSS that passes the CSS check', () => {
      const css = [
        seed?.global_css ?? '',
        ...Object.values(seed?.section_css ?? {}),
      ];
      expect(css.flatMap((layer) => findUnsafeCss(layer))).toEqual([]);
    });
  });
});
