import * as fs from 'fs';
import * as path from 'path';
import { Parser } from 'htmlparser2';
import { bindTemplateSource, hasPhotoSpot } from './template-binder';
import Handlebars from 'handlebars';
import { findUnsafeMarkup, MAX_TEMPLATE_BYTES } from './template-safety';
import { HandlebarsService } from './handlebars.service';
import { TemplateCompositionService } from './template-composition.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import {
  CV_ARRAY_SECTION_KEYS,
  CV_LEAF_FIELDS,
  CV_SECTION_KEYS,
  CV_SINGLETON_SECTION_KEYS,
} from './cv-fields';
import * as creative from './__fixtures__/creative-template';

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

interface Seed {
  layout_html: string;
  sections: Record<string, string>;
}

const loadSeed = (key: string): Seed => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(templatesDir, key, 'index.ts')) as Record<
    string,
    Seed
  >;
  return Object.values(mod).find((v) => v && v.sections) as Seed;
};

/** What the author would write: the same source without any editing attribute. */
const strip = (source: string) =>
  source
    .replace(/\s+data-editable(="[^"]*")?/g, '')
    .replace(/\s+data-path="[^"]*"/g, '')
    .replace(/\s+data-deletable-item(="[^"]*")?/g, '');

/** Every data-path pattern in the source, indexes as `*`. */
const pathsIn = (html: string): Set<string> =>
  new Set(
    [...html.matchAll(/data-path="([^"]+)"/g)].map((m) =>
      m[1].replace(/\{\{[^}]+\}\}/g, '*'),
    ),
  );

const partsOf = (seed: Seed): [string, string][] => [
  ['layout', seed.layout_html],
  ...Object.entries(seed.sections),
];

/** Elements that carry a second data-path, or a data-editable inside one. */
function wiringProblems(html: string): string[] {
  const problems: string[] = [];
  const stack: boolean[] = [];
  const parser = new Parser({
    onopentag(name, attribs) {
      const raw = html.slice(parser.startIndex, parser.endIndex + 1);
      if ((raw.match(/\sdata-path=/g) ?? []).length > 1) {
        problems.push(`two data-path on ${raw}`);
      }
      const editable = 'data-editable' in attribs;
      if (editable && stack.some(Boolean)) {
        problems.push(`nested data-editable on ${raw}`);
      }
      stack.push(editable);
    },
    onclosetag() {
      stack.pop();
    },
  });
  parser.write(html);
  parser.end();
  return problems;
}

describe('bindTemplateSource', () => {
  describe('unit cases', () => {
    it('puts a lone value on its element', () => {
      expect(bindTemplateSource('<p>{{summary}}</p>')).toBe(
        '<p data-editable data-path="summary">{{summary}}</p>',
      );
    });

    it('wraps a value that sits beside label text', () => {
      expect(bindTemplateSource('<span>GPA {{gpa}}</span>')).toBe(
        '<span>GPA <span data-editable data-path="gpa">{{gpa}}</span></span>',
      );
    });

    it('wraps two values on one line, even when they touch', () => {
      expect(bindTemplateSource('<p>{{a}} {{b}}</p>')).toBe(
        '<p><span data-editable data-path="a">{{a}}</span> <span data-editable data-path="b">{{b}}</span></p>',
      );
      expect(bindTemplateSource('<p>{{a}}{{b}}</p>')).toBe(
        '<p><span data-editable data-path="a">{{a}}</span><span data-editable data-path="b">{{b}}</span></p>',
      );
    });

    it('binds both branches of an else', () => {
      expect(
        bindTemplateSource('<p>{{#if show}}{{one}}{{else}}{{two}}{{/if}}</p>'),
      ).toBe(
        '<p>{{#if show}}<span data-editable data-path="one">{{one}}</span>{{else}}<span data-editable data-path="two">{{two}}</span>{{/if}}</p>',
      );
    });

    it('binds a lone value inside an if on the element', () => {
      expect(bindTemplateSource('<b>{{#if x}}{{x}}{{/if}}</b>')).toBe(
        '<b data-editable data-path="x">{{#if x}}{{x}}{{/if}}</b>',
      );
    });

    it('keeps an attribute value as written and binds the text', () => {
      expect(bindTemplateSource('<a href="{{url}}">{{url}}</a>')).toBe(
        '<a data-editable data-path="url" href="{{url}}">{{url}}</a>',
      );
      expect(bindTemplateSource('<a href="{{url}}">link</a>')).toBe(
        '<a href="{{url}}">link</a>',
      );
    });

    it('binds a triple-brace field', () => {
      expect(bindTemplateSource('<div>{{{bio}}}</div>')).toBe(
        '<div data-editable data-path="bio">{{{bio}}}</div>',
      );
    });

    it('marks an img whose src is a field', () => {
      expect(bindTemplateSource('<img src="{{about_me.photo}}" alt="">')).toBe(
        '<img data-editable-image data-path="about_me.photo" src="{{about_me.photo}}" alt="">',
      );
      expect(bindTemplateSource('<img src="x/{{file}}.png">')).toBe(
        '<img src="x/{{file}}.png">',
      );
    });

    it('binds @root.field like the plain field, and no other @ value', () => {
      expect(bindTemplateSource('<p>{{@root.summary}}</p>')).toBe(
        '<p data-editable data-path="summary">{{@root.summary}}</p>',
      );
      expect(
        bindTemplateSource('<img src="{{@root.about_me.photo}}" alt="">'),
      ).toBe(
        '<img data-editable-image data-path="about_me.photo" src="{{@root.about_me.photo}}" alt="">',
      );
      expect(bindTemplateSource('<p>{{@index}}</p>')).toBe('<p>{{@index}}</p>');
      expect(bindTemplateSource('<p>{{@key}}</p>')).toBe('<p>{{@key}}</p>');
      expect(bindTemplateSource('<p>{{@root.__proto__.x}}</p>')).toBe(
        '<p>{{@root.__proto__.x}}</p>',
      );
    });

    it('binds @root.field inside a loop to the top-level path, with no index', () => {
      expect(
        bindTemplateSource(
          '{{#each jobs}}<div><p>{{@root.summary}}</p></div>{{/each}}',
        ),
      ).toContain('<p data-editable data-path="summary">{{@root.summary}}</p>');
    });

    it('marks an img whose src has no quotes', () => {
      expect(bindTemplateSource('<img src={{about_me.photo}} alt="">')).toBe(
        '<img data-editable-image data-path="about_me.photo" src={{about_me.photo}} alt="">',
      );
      expect(bindTemplateSource('<img src={{about_me.photo}}>')).toBe(
        '<img data-editable-image data-path="about_me.photo" src={{about_me.photo}}>',
      );
      expect(bindTemplateSource('<img src={{file}}.png>')).toBe(
        '<img src={{file}}.png>',
      );
    });

    it('binds formatDate and toLowerCase to their argument', () => {
      expect(bindTemplateSource('<i>{{formatDate start}}</i>')).toBe(
        '<i data-editable data-path="start">{{formatDate start}}</i>',
      );
      expect(bindTemplateSource('<i>{{toLowerCase name}}</i>')).toBe(
        '<i data-editable data-path="name">{{toLowerCase name}}</i>',
      );
    });

    it('leaves a two-date helper and joinArray unbound', () => {
      const dates = '<i>{{formatDate a b}}</i>';
      expect(bindTemplateSource(dates)).toBe(dates);
      const join = '<p>{{{joinArray tags "span" "chip"}}}</p>';
      expect(bindTemplateSource(join)).toBe(join);
    });

    it('leaves cvText as plain text, with no path and no wrapper', () => {
      const word = '<h2>{{cvText "contact"}}</h2>';
      expect(bindTemplateSource(word)).toBe(word);
      expect(
        bindTemplateSource(
          '<i>{{formatDate a}} {{cvText "to"}} {{formatDate b}}</i>',
        ),
      ).toBe(
        '<i><span data-editable data-path="a">{{formatDate a}}</span> {{cvText "to"}} <span data-editable data-path="b">{{formatDate b}}</span></i>',
      );
    });

    it('works out paths through nested loops without block params', () => {
      expect(
        bindTemplateSource(
          '{{#each experience}}<div>{{#each highlights}}<li>{{this}}</li>{{/each}}</div>{{/each}}',
        ),
      ).toBe(
        '{{#each experience}}<div data-deletable-item data-path="experience.{{@index}}">{{#each highlights}}<li data-editable data-path="experience.{{@../index}}.highlights.{{@index}}" data-deletable-item>{{this}}</li>{{/each}}</div>{{/each}}',
      );
    });

    it('works out paths through nested loops with block params', () => {
      expect(
        bindTemplateSource(
          '{{#each experience as |job i|}}<div><h3>{{job.title}}</h3>{{#each job.highlights as |h j|}}<li>{{h}}</li>{{/each}}</div>{{/each}}',
        ),
      ).toBe(
        '{{#each experience as |job i|}}<div data-deletable-item data-path="experience.{{@index}}"><h3 data-editable data-path="experience.{{@index}}.title">{{job.title}}</h3>{{#each job.highlights as |h j|}}<li data-editable data-path="experience.{{@../index}}.highlights.{{@index}}" data-deletable-item>{{h}}</li>{{/each}}</div>{{/each}}',
      );
    });

    it('reads a block param without an index name as an index marker', () => {
      expect(
        bindTemplateSource(
          '{{#each projects as |p|}}<p>{{p.name}}</p>{{/each}}',
        ),
      ).toBe(
        '{{#each projects as |p|}}<p data-editable data-path="projects.{{@index}}.name" data-deletable-item>{{p.name}}</p>{{/each}}',
      );
    });

    it('follows {{#with}} and ../', () => {
      expect(
        bindTemplateSource(
          '{{#with about_me}}<h1>{{full_name}}</h1><p>{{../summary}}</p>{{/with}}',
        ),
      ).toBe(
        '{{#with about_me}}<h1 data-editable data-path="about_me.full_name">{{full_name}}</h1><p data-editable data-path="summary">{{../summary}}</p>{{/with}}',
      );
    });

    it('does not put the loop index on an element that holds the loop', () => {
      const out = bindTemplateSource(
        '<p>{{#each tags}}{{this}}, {{/each}}</p>',
      );
      expect(out).toBe(
        '<p>{{#each tags}}<span data-deletable-item data-editable data-path="tags.{{@index}}">{{this}}</span>, {{/each}}</p>',
      );
    });

    it('wraps a multi-root loop body in a div that does not change layout', () => {
      expect(
        bindTemplateSource(
          '<dl>{{#each languages}}<dt>{{name}}</dt><dd>{{level}}</dd>{{/each}}</dl>',
        ),
      ).toBe(
        '<dl>{{#each languages}}<div data-deletable-item data-path="languages.{{@index}}" style="display:contents"><dt data-editable data-path="languages.{{@index}}.name">{{name}}</dt><dd data-editable data-path="languages.{{@index}}.level">{{level}}</dd></div>{{/each}}</dl>',
      );
    });

    it('wraps a multi-root loop in a paragraph with a span', () => {
      const out = bindTemplateSource(
        '<p>{{#each x}}<b>{{a}}</b><i>{{b}}</i>{{/each}}</p>',
      );
      expect(out).toContain(
        '<span data-deletable-item data-path="x.{{@index}}" style="display:contents">',
      );
      expect(out).not.toContain('<div');
    });

    it('marks the row of a table loop, and only the first root of several', () => {
      expect(
        bindTemplateSource(
          '<table><tbody>{{#each certs}}<tr><td>{{name}}</td></tr>{{/each}}</tbody></table>',
        ),
      ).toBe(
        '<table><tbody>{{#each certs}}<tr data-deletable-item data-path="certs.{{@index}}"><td data-editable data-path="certs.{{@index}}.name">{{name}}</td></tr>{{/each}}</tbody></table>',
      );
      const two = bindTemplateSource(
        '<table>{{#each certs}}<tr><td>{{a}}</td></tr><tr><td>{{b}}</td></tr>{{/each}}</table>',
      );
      expect(two).not.toContain('<div');
      expect(two.match(/data-deletable-item/g)).toHaveLength(1);
    });

    it('does not wrap text where a span would break the HTML', () => {
      const title = '<title>{{about_me.full_name}}</title>';
      expect(bindTemplateSource(title)).toBe(title);
      const row = '<table><tr>{{a}}<td>x</td></tr></table>';
      expect(bindTemplateSource(row)).toBe(row);
    });

    it('does not bind inside an HTML comment or a style element', () => {
      const source = '<!-- {{a}} --><style>.x{content:"{{b}}"}</style>';
      expect(bindTemplateSource(source)).toBe(source);
    });

    it('leaves what is already wired exactly as it is', () => {
      const wired =
        '<h1 data-editable data-path="x">{{y}} text <b>{{z}}</b></h1>';
      expect(bindTemplateSource(wired)).toBe(wired);
      const pathOnly = '<p data-path="x">{{a}}</p>';
      expect(bindTemplateSource(pathOnly)).toBe(pathOnly);
      const loop =
        '{{#each a}}<li data-deletable-item data-path="a.{{@index}}"><b>{{this}}</b> x</li>{{/each}}';
      // The item is wired already; only the loose value is new
      expect(bindTemplateSource(loop)).not.toContain('<div');
      expect(
        bindTemplateSource(loop).match(/data-deletable-item/g),
      ).toHaveLength(1);
    });

    it('adds the item path to a marked loop root that has no data-path', () => {
      const source =
        '{{#each experience}}<li data-deletable-item><b>{{title}}</b></li>{{/each}}';
      const bound = bindTemplateSource(source);
      expect(bound).toContain(
        '<li data-path="experience.{{@index}}" data-deletable-item>',
      );
      expect(bindTemplateSource(bound)).toBe(bound);
    });

    it('leaves a wrong data-path on a marked loop root alone', () => {
      const source =
        '{{#each experience}}<li data-deletable-item data-path="oops"><b>{{title}}</b></li>{{/each}}';
      expect(bindTemplateSource(source)).toContain(
        '<li data-deletable-item data-path="oops">',
      );
    });

    it('returns source that does not parse unchanged', () => {
      const broken = '<p>{{#each x}}{{y}}</p>';
      expect(bindTemplateSource(broken)).toBe(broken);
    });

    it('does nothing to unsafe path parts', () => {
      const source = '<p>{{__proto__.x}}</p><p>{{constructor}}</p>';
      expect(bindTemplateSource(source)).toBe(source);
    });

    it('is idempotent', () => {
      const sources = [
        '<p>{{a}} {{b}}</p>',
        '<dl>{{#each languages}}<dt>{{name}}</dt><dd>{{level}}</dd>{{/each}}</dl>',
        '<table>{{#each c}}<tr><td>{{a}}</td></tr><tr><td>{{b}}</td></tr>{{/each}}</table>',
        '{{#each experience as |job i|}}<div><h3>{{job.title}}</h3>{{#each job.highlights as |h j|}}<li>{{h}}</li>{{/each}}</div>{{/each}}',
        '<a href="{{url}}">{{url}}</a><img src="{{p}}">',
        '<p>{{#each tags}}{{this}}, {{/each}}</p>',
        '<p>{{#if show}}{{one}}{{else}}{{two}}{{/if}}</p>',
      ];
      for (const source of sources) {
        const once = bindTemplateSource(source);
        expect(once).not.toBe(source);
        expect(bindTemplateSource(once)).toBe(once);
      }
    });
  });

  describe('seeded templates', () => {
    // The seeds made before the binder, with editing attributes by hand
    const ORIGINAL_EIGHT = [
      'ats-corporate',
      'ats-modern',
      'classic-columnar',
      'classic-harmony',
      'classic-professional',
      'corporate-creative-fusion',
      'modern-professional',
      'the-executive',
    ];
    // Paths the original markup did not wire, which binding adds
    const KNOWN_EXTRA: Record<string, string[]> = {
      // Its loop items had no data-deletable-item or data-path (10 of 88 deletable)
      'corporate-creative-fusion': [
        'skills.categorized.*',
        ...[
          'experience',
          'projects',
          'education',
          'certifications',
          'awards',
          'publications',
          'languages',
          'volunteer_experience',
        ].map((section) => `${section}.*`),
      ],
    };
    let recovered = 0;

    // Written before the binder, with editing attributes by hand: the binder has
    // to recover the same paths. Newer seeds have none, and the check covers them.
    const handWired = seedKeys.filter((key) =>
      partsOf(loadSeed(key)).some(([, html]) => pathsIn(html).size > 0),
    );

    it('finds the 8 original hand-wired seeds among at least 12', () => {
      expect(seedKeys.length).toBeGreaterThanOrEqual(12);
      expect(handWired).toEqual(expect.arrayContaining(ORIGINAL_EIGHT));
    });

    describe.each(handWired)('%s', (key) => {
      const seed = loadSeed(key);

      it('recovers every path from source with the attributes stripped', () => {
        const original = new Set<string>();
        const got = new Set<string>();
        for (const [, html] of partsOf(seed)) {
          pathsIn(html).forEach((p) => original.add(p));
          pathsIn(bindTemplateSource(strip(html))).forEach((p) => got.add(p));
        }
        const missed = [...original].filter((p) => !got.has(p));
        const extra = [...got]
          .filter((p) => !original.has(p))
          .filter((p) => !(KNOWN_EXTRA[key] ?? []).includes(p));
        expect(missed).toEqual([]);
        expect(extra).toEqual([]);
        recovered += original.size;
      });

      it('keeps the same paths, with no double wiring, when attributes are left in', () => {
        for (const [part, html] of partsOf(seed)) {
          const bound = bindTemplateSource(html);
          const before = pathsIn(html);
          const after = pathsIn(bound);
          expect([...before].filter((p) => !after.has(p))).toEqual([]);
          expect(
            [...after]
              .filter((p) => !before.has(p))
              .filter((p) => !(KNOWN_EXTRA[key] ?? []).includes(p)),
          ).toEqual([]);
          // Some seeds repeat a data-path on one element already; binding adds none
          expect({ part, problems: wiringProblems(bound) }).toEqual({
            part,
            problems: wiringProblems(html),
          });
          expect(bindTemplateSource(bound)).toBe(bound);
        }
      });

      it('gives sections that parse and are safe, stripped and bound', () => {
        for (const [name, html] of Object.entries(seed.sections)) {
          const bound = bindTemplateSource(strip(html));
          expect(() => Handlebars.parse(bound)).not.toThrow();
          expect({ name, unsafe: findUnsafeMarkup(bound) }).toEqual({
            name,
            unsafe: [],
          });
        }
      });

      it('is idempotent on stripped source', () => {
        for (const [, html] of partsOf(seed)) {
          const once = bindTemplateSource(strip(html));
          expect(bindTemplateSource(once)).toBe(once);
        }
      });
    });

    it('recovered paths from every seed', () => {
      expect(recovered).toBeGreaterThan(400);
    });
  });

  describe('a plain-HTML design', () => {
    const compose = new TemplateCompositionService(
      null as never,
      new HandlebarsService(),
      null as never,
    );
    const html = compose.composeFromParts(
      creative.layout_html,
      creative.sections,
    );

    it('has a path for every CV field', () => {
      const got = pathsIn(html);
      const missing = CV_LEAF_FIELDS.filter((field) => !got.has(field));
      expect(missing).toEqual([]);
    });

    it('has no double wiring', () => {
      expect(wiringProblems(html)).toEqual([]);
    });

    it('renders with sample data without throwing', () => {
      const handlebars = new HandlebarsService();
      expect(() =>
        handlebars.compile(html, {
          ...DEFAULT_PLACEHOLDER_DATA,
          section_order: [],
        }),
      ).not.toThrow();
    });
  });
});

describe('hasPhotoSpot', () => {
  it('is true for an img whose src is the photo field', () => {
    expect(hasPhotoSpot('<img src="{{about_me.photo}}">', {})).toBe(true);
  });

  it('is true for the @root form and for an unquoted src', () => {
    expect(hasPhotoSpot('<img src="{{@root.about_me.photo}}">', {})).toBe(true);
    expect(hasPhotoSpot('<img src={{about_me.photo}}>', {})).toBe(true);
  });

  it('is true for the photo inside {{#with about_me}}', () => {
    expect(
      hasPhotoSpot('{{#with about_me}}<img src="{{photo}}">{{/with}}', {}),
    ).toBe(true);
  });

  it('is true when only a section has it', () => {
    expect(
      hasPhotoSpot('<div>{{#> section "about_me"}}{{/section}}</div>', {
        summary: '<p>{{summary}}</p>',
        about_me: '<img class="me" src="{{about_me.photo}}" alt="">',
      }),
    ).toBe(true);
  });

  it('is false for a template without a photo', () => {
    expect(
      hasPhotoSpot('<h1>{{about_me.full_name}}</h1>', {
        summary: '<img src="{{about_me.logo}}">',
      }),
    ).toBe(false);
  });

  it('is false for the photo in an HTML comment', () => {
    expect(
      hasPhotoSpot('<!-- <img src="{{about_me.photo}}"> --><p>x</p>', {}),
    ).toBe(false);
  });

  it('is false for the photo printed as text only', () => {
    expect(hasPhotoSpot('<p>{{about_me.photo}}</p>', {})).toBe(false);
  });

  it('is false for an empty template', () => {
    expect(hasPhotoSpot('', {})).toBe(false);
  });

  it('is true for an upper-case img and src', () => {
    expect(hasPhotoSpot('<IMG SRC="{{about_me.photo}}">', {})).toBe(true);
  });

  it('is true for a photo read with lookup and a literal key', () => {
    expect(hasPhotoSpot('<img src="{{lookup about_me "photo"}}">', {})).toBe(
      true,
    );
    expect(hasPhotoSpot('<img src="{{lookup about_me "logo"}}">', {})).toBe(
      false,
    );
  });

  describe('a section the layout does not place', () => {
    const photo = '<img src="{{about_me.photo}}">';
    const place = (key: string) =>
      `<div>{{#> section "${key}"}}{{/section}}</div>`;

    it('is false when the photo is only in a section nobody places', () => {
      expect(hasPhotoSpot(place('summary'), { about_me: photo })).toBe(false);
      expect(hasPhotoSpot('<div></div>', { about_me: photo })).toBe(false);
    });

    it('is true when the layout places that section', () => {
      expect(hasPhotoSpot(place('about_me'), { about_me: photo })).toBe(true);
    });

    it('is a literal list of the sections a layout can place', () => {
      const keys = (key: string) => place(key);
      for (const key of CV_SECTION_KEYS) {
        expect(hasPhotoSpot(keys(key), { [key]: photo })).toBe(true);
      }
    });

    it('agrees with what the composer places, for each way a layout may write it', () => {
      const compose = new TemplateCompositionService(
        null as never,
        new HandlebarsService(),
        null as never,
      );
      const layouts = [
        place('about_me'),
        place('summary'),
        '<div>{{#>  section   "about_me" }}{{/section}}</div>',
        '<div>{{#> section "about_me"}} {{/section}}</div>',
        '<div>{{#> section "about_me"}}{{/section}}{{#> section "about_me"}}{{/section}}</div>',
        '<div>{{> section "about_me"}}</div>',
        '<div>{{#> section "bogus"}}{{/section}}</div>',
        '<div></div>',
      ];
      for (const layout of layouts) {
        const sections = { about_me: photo, bogus: photo };
        const composed = compose.composeFromParts(layout, sections);
        expect(hasPhotoSpot(layout, sections)).toBe(
          /<img[^>]*data-path="about_me\.photo"/i.test(composed),
        );
      }
    });

    it('is true for the three known photo seeds and any other that shows one, as their composed layouts show', () => {
      const compose = new TemplateCompositionService(
        null as never,
        new HandlebarsService(),
        null as never,
      );
      const withPhoto = seedKeys.filter((key) => {
        const seed = loadSeed(key);
        const shown = /<img[^>]*data-path="about_me\.photo"/i.test(
          compose.composeFromParts(seed.layout_html, seed.sections),
        );
        expect(hasPhotoSpot(seed.layout_html, seed.sections)).toBe(shown);
        return shown;
      });
      // Seeds made later may have a photo spot too
      expect(withPhoto).toEqual(
        expect.arrayContaining([
          'editorial-portrait',
          'facet',
          'portrait-column',
        ]),
      );
    });
  });
});

/** What a reader sees: the rendered markup with every tag taken out. */
const printed = (source: string, data: object = {}) =>
  Handlebars.compile(source)(data).replace(/<[^>]*>/g, '');

describe('bindTemplateSource edge cases', () => {
  describe('an inner loop that reuses the outer loop index name', () => {
    const source =
      '{{#each experience as |job i|}}<div>{{#each job.highlights as |h i|}}<p>{{h}}</p>{{/each}}</div>{{/each}}';

    it('binds with the loop indexes, not the author names', () => {
      expect(bindTemplateSource(source)).toBe(
        '{{#each experience as |job i|}}<div data-deletable-item data-path="experience.{{@index}}">{{#each job.highlights as |h i|}}<p data-editable data-path="experience.{{@../index}}.highlights.{{@index}}" data-deletable-item>{{h}}</p>{{/each}}</div>{{/each}}',
      );
    });

    it('gives every bullet of every job its own path when rendered', () => {
      const html = Handlebars.compile(bindTemplateSource(source))({
        experience: [{ highlights: ['a', 'b'] }, { highlights: ['c', 'd'] }],
      });
      const paths = [...html.matchAll(/data-path="([^"]+)"/g)].map((m) => m[1]);
      expect(paths).toEqual([
        'experience.0',
        'experience.0.highlights.0',
        'experience.0.highlights.1',
        'experience.1',
        'experience.1.highlights.0',
        'experience.1.highlights.1',
      ]);
    });
  });

  describe('text in an SVG', () => {
    it('is not offered for editing, alone or beside other text', () => {
      for (const source of [
        '<svg><text>{{summary}}</text></svg>',
        '<svg><text>Label: {{summary}}</text></svg>',
        '<svg><text x="1"><tspan>{{summary}}</tspan> and {{about_me.email}}</text></svg>',
      ]) {
        expect(bindTemplateSource(source)).toBe(source);
      }
    });

    it('still binds the HTML around it, and HTML inside a foreignObject', () => {
      expect(bindTemplateSource('<svg></svg><p>{{summary}}</p>')).toBe(
        '<svg></svg><p data-editable data-path="summary">{{summary}}</p>',
      );
      expect(
        bindTemplateSource(
          '<svg><foreignObject><div>{{summary}}</div></foreignObject></svg>',
        ),
      ).toBe(
        '<svg><foreignObject><div data-editable data-path="summary">{{summary}}</div></foreignObject></svg>',
      );
    });
  });

  describe('a loop item with more than one root', () => {
    it('wraps an element and the text beside it, so delete targets the item', () => {
      expect(
        bindTemplateSource(
          '{{#each languages}}<strong>{{language_name}}</strong> ({{proficiency}}){{/each}}',
        ),
      ).toBe(
        '{{#each languages}}<div data-deletable-item data-path="languages.{{@index}}" style="display:contents"><strong data-editable data-path="languages.{{@index}}.language_name">{{language_name}}</strong> (<span data-editable data-path="languages.{{@index}}.proficiency">{{proficiency}}</span>)</div>{{/each}}',
      );
    });

    it('wraps an element and the separator after it', () => {
      const out = bindTemplateSource(
        '<p>{{#each a}}<b>{{x}}</b>{{#unless @last}}, {{/unless}}{{/each}}</p>',
      );
      expect(out).toContain(
        '<span data-deletable-item data-path="a.{{@index}}" style="display:contents"><b data-editable',
      );
      expect(out.match(/data-deletable-item/g)).toHaveLength(1);
    });

    it('marks the lone element when only whitespace, comments and tags are beside it', () => {
      const out = bindTemplateSource(
        '<ul>{{#each a}}\n  {{! note }}\n  {{#if x}}<li>{{y}}</li>{{/if}}\n  <!-- c -->\n{{/each}}</ul>',
      );
      expect(out).toContain('<li data-editable data-path="a.{{@index}}.y"');
      expect(out).toContain('data-deletable-item');
      expect(out).not.toContain('display:contents');
    });

    it('wraps with a <g> in an SVG and a <div> in a foreignObject', () => {
      expect(
        bindTemplateSource(
          '<svg>{{#each a}}<circle></circle><rect></rect>{{/each}}</svg>',
        ),
      ).toBe(
        '<svg>{{#each a}}<g data-deletable-item data-path="a.{{@index}}" style="display:contents"><circle></circle><rect></rect></g>{{/each}}</svg>',
      );
      expect(
        bindTemplateSource(
          '<svg><foreignObject>{{#each a}}<b>{{x}}</b><i>{{y}}</i>{{/each}}</foreignObject></svg>',
        ),
      ).toContain('<div data-deletable-item data-path="a.{{@index}}"');
    });

    it('is the same when bound again', () => {
      const once = bindTemplateSource(
        '{{#each languages}}<strong>{{language_name}}</strong> ({{proficiency}}){{/each}}',
      );
      expect(bindTemplateSource(once)).toBe(once);
    });
  });

  describe('{{else}} on a loop', () => {
    it('closes the wrapper before {{else}}, {{else if}} and an empty {{else}}', () => {
      const wrapper =
        '<div data-deletable-item data-path="a.{{@index}}" style="display:contents"><b data-editable data-path="a.{{@index}}.x">{{x}}</b><i data-editable data-path="a.{{@index}}.y">{{y}}</i></div>';
      for (const tail of [
        '{{else if b}}<p>none</p>',
        '{{else}}<p>none</p>',
        '{{else}}',
        '{{^}}<p>none</p>',
      ]) {
        expect(
          bindTemplateSource(
            `<ul>{{#each a}}<b>{{x}}</b><i>{{y}}</i>${tail}{{/each}}</ul>`,
          ),
        ).toBe(`<ul>{{#each a}}${wrapper}${tail}{{/each}}</ul>`);
      }
    });

    it('closes it before an {{else}} with nothing in the loop but text', () => {
      expect(
        bindTemplateSource(
          '<ul>{{#each a}}<b>{{x}}</b> and <i>{{y}}</i>{{else if b}}{{x}}{{/each}}</ul>',
        ),
      ).toContain('</i></div>{{else if b}}');
    });
  });

  describe('line breaks', () => {
    it('reads a lone \\r as a line break, so the source is not wrapped whole', () => {
      expect(bindTemplateSource('a\r<p>{{x}}</p>\rb')).toBe(
        'a\r<p data-editable data-path="x">{{x}}</p>\rb',
      );
      expect(bindTemplateSource('\r\r<p>{{x}} y</p>\r')).toBe(
        '\r\r<p><span data-editable data-path="x">{{x}}</span> y</p>\r',
      );
    });

    it('binds the same with \\n, \\r\\n and \\r', () => {
      const lines = ['<div>', '  <p>{{a}} b</p>', '  <p>c {{d}}</p>', '</div>'];
      const bound = (eol: string) =>
        bindTemplateSource(lines.join(eol)).split(eol).join('\n');
      expect(bound('\r\n')).toBe(bound('\n'));
      expect(bound('\r')).toBe(bound('\n'));
    });
  });

  describe('whitespace control with ~', () => {
    const data = {
      x: 'X',
      b: 'B',
      a: [{ x: '1', y: '2' }],
    };
    const sources = [
      '<p>a {{~x~}} b</p>',
      '<p>a   {{~x}} b</p>',
      '<p>a {{x~}}   b</p>',
      '<p>a {{x}} b</p>',
      '<p>{{x~}} {{~b}}</p>',
      '<p>t {{~#each a~}}  <b>{{x}}</b>  <i>{{y}}</i>  {{~/each~}}  u</p>',
      '<p>{{#each a}}  <b>{{x}}</b>  and  {{~else}}  none  {{/each}}</p>',
    ];

    it.each(sources)('prints what the author asked for: %s', (source) => {
      const bound = bindTemplateSource(source);
      expect(bound).not.toBe(source);
      expect(printed(bound, data)).toBe(printed(source, data));
    });

    it('leaves a space the author did not strip', () => {
      expect(bindTemplateSource('<p>a {{x}} b</p>')).toBe(
        '<p>a <span data-editable data-path="x">{{x}}</span> b</p>',
      );
    });
  });

  describe('a loop over a section that is not a list', () => {
    it('binds no item path for about_me, summary or skills', () => {
      for (const key of CV_SINGLETON_SECTION_KEYS) {
        const source = `{{#each ${key}}}<p>{{name}}</p><p>{{this}}</p>{{/each}}`;
        expect(bindTemplateSource(source)).toBe(source);
      }
    });

    it('still binds a loop over every list section', () => {
      for (const key of CV_ARRAY_SECTION_KEYS) {
        expect(
          bindTemplateSource(`{{#each ${key}}}<p>{{name}}</p>{{/each}}`),
        ).toContain(`data-path="${key}.{{@index}}.name"`);
      }
      expect(
        bindTemplateSource('{{#each skills.categorized}}<p>{{c}}</p>{{/each}}'),
      ).toContain('data-path="skills.categorized.{{@index}}.c"');
    });

    it('still binds an absolute path inside it', () => {
      expect(
        bindTemplateSource(
          '{{#each about_me}}<p>{{@root.summary}}</p>{{/each}}',
        ),
      ).toBe(
        '{{#each about_me}}<p data-editable data-path="summary">{{@root.summary}}</p>{{/each}}',
      );
    });
  });

  describe('an img attribute that only ends in src', () => {
    it('does not bind data-src', () => {
      for (const source of [
        '<img data-src="{{about_me.full_name}}" src="a.png">',
        '<img data-src={{about_me.full_name}} class="a">',
        '<img xlink:src="{{about_me.full_name}}">',
      ]) {
        expect(bindTemplateSource(source)).toBe(source);
      }
    });

    it('binds the src beside it', () => {
      expect(
        bindTemplateSource(
          '<img data-src="{{about_me.full_name}}" src="{{about_me.photo}}">',
        ),
      ).toBe(
        '<img data-editable-image data-path="about_me.photo" data-src="{{about_me.full_name}}" src="{{about_me.photo}}">',
      );
    });
  });

  describe('lookup with a literal key', () => {
    it('binds the field it prints', () => {
      expect(bindTemplateSource('<p>{{lookup about_me "full_name"}}</p>')).toBe(
        '<p data-editable data-path="about_me.full_name">{{lookup about_me "full_name"}}</p>',
      );
      expect(
        bindTemplateSource(
          '{{#each experience as |j|}}<p>{{lookup j "job_title"}}</p>{{/each}}',
        ),
      ).toContain('data-path="experience.{{@index}}.job_title"');
      expect(
        bindTemplateSource('<img src="{{lookup about_me "photo"}}">'),
      ).toContain('data-editable-image data-path="about_me.photo"');
    });

    it('leaves a variable key and an unsafe key unbound', () => {
      for (const source of [
        '<p>{{lookup about_me key}}</p>',
        '<p>{{lookup about_me "__proto__"}}</p>',
        '<p>{{lookup about_me "a b"}}</p>',
        '<p>{{lookup about_me "a" "b"}}</p>',
      ]) {
        expect(bindTemplateSource(source)).toBe(source);
      }
    });
  });
});

describe('bindTemplateSource stays linear', () => {
  // About the largest source a template may have (200 KB), as in
  // render-limits.spec.ts: just over a limit, so a quadratic fix fails in a
  // moment. Each one is a shape a fix could scan for from the start, again, at
  // every loop or every value.
  const bindWithin = (source: string) => {
    expect(source.length).toBeLessThanOrEqual(MAX_TEMPLATE_BYTES);
    const started = Date.now();
    const out = bindTemplateSource(source);
    expect(Date.now() - started).toBeLessThan(1000);
    return out;
  };

  it('binds thousands of loops that each hold an element and text', () => {
    const out = bindWithin('{{#each a}}<b>{{x}}</b>, {{/each}}'.repeat(5500));
    expect(out.match(/display:contents/g)).toHaveLength(5500);
  });

  it('binds thousands of loops with an else branch', () => {
    const out = bindWithin(
      '<ul>{{#each a}}<b>{{x}}</b><i>{{y}}</i>{{else if b}}<p>n</p>{{/each}}</ul>'.repeat(
        2600,
      ),
    );
    expect(out.match(/<\/div>\{\{else if b\}\}/g)).toHaveLength(2600);
  });

  it('binds thousands of values that strip their space', () => {
    const out = bindWithin('<p>a {{~v~}} b</p>'.repeat(10000));
    expect(out.match(/<span data-editable/g)).toHaveLength(10000);
    expect(out).not.toContain(' <span');
  });

  it('binds two values that strip one huge run of space', () => {
    const out = bindWithin(`<p>{{a~}}${' '.repeat(190000)}{{~b}}</p>`);
    expect(out.length).toBeLessThan(1000);
  });

  it('binds thousands of lines ended by a lone \\r', () => {
    const out = bindWithin('<p>{{v}}</p>\r'.repeat(15000));
    expect(out.match(/data-editable/g)).toHaveLength(15000);
  });

  it('binds a loop that holds thousands of comments beside its element', () => {
    const out = bindWithin(
      `{{#each a}}<b>{{x}}</b>${'<!-- c -->'.repeat(15000)}{{/each}}`,
    );
    expect(out).not.toContain('display:contents');
  });

  it('binds thousands of lookups and nested loops', () => {
    const out = bindWithin(
      '{{#each a as |i|}}{{#each i.b as |j|}}<p>{{lookup j "k"}}</p>{{/each}}{{/each}}'.repeat(
        2000,
      ),
    );
    expect(out.match(/data-editable/g)).toHaveLength(2000);
  });
});
