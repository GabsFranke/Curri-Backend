import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import {
  checkSeedPersona,
  loadSeedFolder,
  loadSeedTranslations,
} from '../../../prisma/seed_data/load-seed-folder';
import { SAMPLE_PERSONAS } from '../sample-cv/sample-cv';
import { writeSeedFolderFiles } from './try-template.lib';

// What breaks a backtick string or an escape: a backslash escape, a backtick,
// ${} and a Handlebars block
const globalCss = [
  '.item::before { content: "\\2022"; }',
  '.code::after { content: "`tick`"; }',
  '.price { content: "${x}"; }',
  '{{#if a}}.x { color: red; }{{else}}.y { color: blue; }{{/if}}',
].join('\n');

const input = {
  name: 'Round "Trip"',
  description: 'Has a `backtick`, a ${placeholder} and a \\ backslash.',
  styleIds: ['modern', 'bold'],
  layoutHtml:
    '<div class="cv-container">{{#each skills}}<p>${x}</p>{{/each}}</div>',
  globalCss,
  styleVariables: { typography: { font_family: 'Arial' } },
  sections: { summary: '<p>{{summary}} \\2022 `x`</p>', work_history: '<i/>' },
  sectionCss: { summary: '.s::before { content: "\\2022"; }' },
};

describe('loadSeedFolder', () => {
  let root: string;
  let dir: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'load-seed-'));
    dir = path.join(root, 'round-trip-test');
    writeSeedFolderFiles(dir, input);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('gives back every value byte for byte', () => {
    expect(loadSeedFolder(dir)).toEqual({
      seed_key: 'round-trip-test',
      name: input.name,
      description: input.description,
      styleIds: input.styleIds,
      layout_html: input.layoutHtml,
      sections: input.sections,
      global_css: globalCss,
      section_css: input.sectionCss,
      style_variables: input.styleVariables,
      is_public: true,
    });
    expect(fs.readFileSync(path.join(dir, 'styles.css'), 'utf-8')).toBe(
      globalCss,
    );
  });

  it('writes plain files and no code', () => {
    expect(fs.readdirSync(dir).sort()).toEqual([
      'layout.hbs',
      'meta.json',
      'sections',
      'style-variables.json',
      'styles.css',
    ]);
    expect(fs.readdirSync(path.join(dir, 'sections')).sort()).toEqual([
      'summary.css',
      'summary.hbs',
      'work_history.hbs',
    ]);
  });

  it('carries a 3D template scene.js through as text, and has none without it', () => {
    expect(loadSeedFolder(dir)).not.toHaveProperty('scene_js');
    const sceneJs = 'export default function scene() { return `${a}\\n`; }';
    writeSeedFolderFiles(dir, { ...input, sceneJs });
    expect(fs.readFileSync(path.join(dir, 'scene.js'), 'utf-8')).toBe(sceneJs);
    expect(loadSeedFolder(dir).scene_js).toBe(sceneJs);
  });

  describe('the sample persona', () => {
    const [MAYA, SECOND] = SAMPLE_PERSONAS;
    const SOURCE = {
      page: 'https://unsplash.com/photos/a-woman-smiling-Ab12_x',
      image: 'https://images.unsplash.com/photo-1234-abcd?w=600',
      photographer: 'Jane Doe',
    };
    const put = (file: string, content: string | Buffer) =>
      fs.writeFileSync(path.join(dir, file), content);
    const photo = () =>
      sharp({
        create: {
          width: 480,
          height: 600,
          channels: 3,
          background: { r: 20, g: 120, b: 200 },
        },
      })
        .webp()
        .toBuffer();

    it('has none without a persona.json', () => {
      expect(loadSeedFolder(dir)).not.toHaveProperty('sample_persona');
    });

    it('reads a built-in persona', () => {
      put('persona.json', JSON.stringify({ persona: MAYA.id }));
      expect(loadSeedFolder(dir).sample_persona).toEqual({ persona: MAYA.id });
    });

    it('reads a written persona that borrows a portrait', () => {
      put('persona.json', JSON.stringify({ cv: MAYA.cv, photo: SECOND.id }));
      expect(loadSeedFolder(dir).sample_persona).toEqual({
        cv: MAYA.cv,
        photo: SECOND.id,
      });
    });

    it('reads a written persona with its own photo into the stored form', async () => {
      const bytes = await photo();
      put(
        'persona.json',
        JSON.stringify({ cv: MAYA.cv, photo_source: SOURCE }),
      );
      put('persona.webp', bytes);
      expect(loadSeedFolder(dir).sample_persona).toEqual({
        cv: MAYA.cv,
        photo_data: `data:image/webp;base64,${bytes.toString('base64')}`,
        photo_source: SOURCE,
      });
    });

    it('lists the problems of a persona.json', () => {
      put('persona.json', JSON.stringify({ persona: 'nobody-here' }));
      expect(() => loadSeedFolder(dir)).toThrow(
        /Seed folder .*: persona\.json is not valid:\n- persona "nobody-here"/,
      );
    });

    it('throws on a persona.json that is not JSON', () => {
      put('persona.json', '{nope');
      expect(() => loadSeedFolder(dir)).toThrow(
        'persona.json is not valid JSON',
      );
    });

    it('throws on a persona.webp without a persona.json', async () => {
      put('persona.webp', await photo());
      expect(() => loadSeedFolder(dir)).toThrow(
        /Seed folder .*: persona\.webp needs a persona\.json with a photo_source/,
      );
    });

    it('throws on a persona.webp beside a persona.json that has no photo_source', async () => {
      put('persona.json', JSON.stringify({ persona: MAYA.id }));
      put('persona.webp', await photo());
      expect(() => loadSeedFolder(dir)).toThrow(
        /persona\.webp is only used with a photo_source/,
      );
    });

    it('throws on a photo_source without a persona.webp', () => {
      put(
        'persona.json',
        JSON.stringify({ cv: MAYA.cv, photo_source: SOURCE }),
      );
      expect(() => loadSeedFolder(dir)).toThrow(
        /Seed folder .*: persona\.json has a photo_source, so persona\.webp is missing/,
      );
    });
  });

  it('ignores is_public in meta.json', () => {
    const metaFile = path.join(dir, 'meta.json');
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf-8')) as object;
    fs.writeFileSync(metaFile, JSON.stringify({ ...meta, is_public: false }));
    expect(loadSeedFolder(dir).is_public).toBe(true);
  });

  it.each(['meta.json', 'layout.hbs', 'styles.css', 'style-variables.json'])(
    'throws when %s is missing',
    (file) => {
      fs.rmSync(path.join(dir, file));
      expect(() => loadSeedFolder(dir)).toThrow(file);
    },
  );

  it('throws when the sections folder is missing', () => {
    fs.rmSync(path.join(dir, 'sections'), { recursive: true });
    expect(() => loadSeedFolder(dir)).toThrow('sections');
  });

  it.each([
    ['name', { description: 'd', styleIds: ['a'] }],
    ['name', { name: 5, description: 'd', styleIds: ['a'] }],
    ['description', { name: 'n', description: null, styleIds: ['a'] }],
    ['styleIds', { name: 'n', description: 'd', styleIds: 'a' }],
    ['styleIds', { name: 'n', description: 'd', styleIds: [1] }],
  ])('throws on a wrong %s in meta.json', (field, meta) => {
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    expect(() => loadSeedFolder(dir)).toThrow(field);
  });

  it('throws on meta.json or style-variables.json that is not the right JSON', () => {
    fs.writeFileSync(path.join(dir, 'meta.json'), '[]');
    expect(() => loadSeedFolder(dir)).toThrow('meta.json');
    fs.writeFileSync(path.join(dir, 'meta.json'), '{not json');
    expect(() => loadSeedFolder(dir)).toThrow('meta.json');
    writeSeedFolderFiles(dir, input);
    fs.writeFileSync(path.join(dir, 'style-variables.json'), '"text"');
    expect(() => loadSeedFolder(dir)).toThrow('style-variables.json');
  });

  it('throws on a file in sections/ that is no section file', () => {
    fs.writeFileSync(path.join(dir, 'sections', 'evil.ts'), 'x');
    expect(() => loadSeedFolder(dir)).toThrow('evil.ts');
  });
});

describe('checkSeedPersona', () => {
  const [MAYA, SECOND] = SAMPLE_PERSONAS;

  it('returns a built-in persona and a written one that borrows a portrait', () => {
    expect(checkSeedPersona({ persona: MAYA.id }, 'T')).toEqual({
      persona: MAYA.id,
    });
    const written = { cv: MAYA.cv, photo: SECOND.id };
    expect(checkSeedPersona(written, 'T')).toEqual(written);
  });

  it('names the template and the problems of a bad persona', () => {
    expect(() =>
      checkSeedPersona({ persona: 'nobody-here' }, 'Template "x"'),
    ).toThrow(
      /Template "x": sample_persona is not valid:\n- persona "nobody-here"/,
    );
  });

  it('refuses a photo_source, which needs a persona.webp', () => {
    expect(() =>
      checkSeedPersona(
        {
          cv: MAYA.cv,
          photo_source: {
            page: 'https://unsplash.com/photos/abc',
            image: 'https://images.unsplash.com/photo-1-x',
            photographer: 'J',
          },
        },
        'T',
      ),
    ).toThrow('needs its photo');
  });

  it('refuses a stored form 3 that is not valid', () => {
    expect(() =>
      checkSeedPersona({ cv: MAYA.cv, photo_data: 'nope' }, 'T'),
    ).toThrow('T: sample_persona is not valid');
  });
});

describe('writeSeedFolderFiles', () => {
  it.each(['../evil', 'Bad', 'a-b', 'a.b', ''])(
    'refuses the section key %j before any path is made',
    (key) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'write-seed-'));
      try {
        expect(() =>
          writeSeedFolderFiles(path.join(root, 'x'), {
            ...input,
            sections: { [key]: '<p/>' },
          }),
        ).toThrow('Section key');
        expect(fs.existsSync(path.join(root, 'x'))).toBe(false);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

describe('a seed folder next to the written index.ts', () => {
  let root: string;

  beforeEach(() => {
    // prisma/seed_data in miniature: the loader, and templates/<name>/. It sits
    // in backend/prisma/ so the loader's ../../src import still resolves.
    root = fs.mkdtempSync(
      path.join(__dirname, '..', '..', '..', 'prisma', 'seed-data-spec-'),
    );
    fs.copyFileSync(
      path.join(
        __dirname,
        '..',
        '..',
        '..',
        'prisma',
        'seed_data',
        'load-seed-folder.ts',
      ),
      path.join(root, 'load-seed-folder.ts'),
    );
    const dir = path.join(root, 'templates', 'round-trip-test');
    writeSeedFolderFiles(dir, input);
    fs.writeFileSync(
      path.join(dir, 'index.ts'),
      "import { loadSeedFolder } from '../../load-seed-folder';\n\nexport const round_trip_testData = loadSeedFolder(__dirname);\n",
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const load = () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(
      path.join(root, 'templates', 'round-trip-test', 'index.ts'),
    ) as Record<string, Record<string, unknown>>;

  it('is found the way the seed specs load it', () => {
    const seed = Object.values(load()).find((v) => v && v.sections);
    expect(seed?.seed_key).toBe('round-trip-test');
    expect(seed?.global_css).toBe(globalCss);
    expect(seed?.is_public).toBe(true);
  });

  it('is found the way prisma/seed.ts loads it', () => {
    const data = load();
    const key = Object.keys(data).find(
      (k) => k !== 'default' && typeof data[k] === 'object',
    );
    expect(key).toBe('round_trip_testData');
    expect(data[key as string].name).toBe(input.name);
    expect(data[key as string].styleIds).toEqual(input.styleIds);
  });
});

describe('loadSeedTranslations', () => {
  const [MAYA, SECOND] = SAMPLE_PERSONAS;
  const written = { cv: MAYA.cv, photo: SECOND.id };
  const translatedCv = { ...MAYA.cv, summary: 'Resumen traducido' };
  let root: string;

  const put = (file: string, value: unknown) => {
    fs.mkdirSync(path.join(root, 'i18n'), { recursive: true });
    fs.writeFileSync(path.join(root, 'i18n', file), JSON.stringify(value));
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-i18n-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('is empty without an i18n folder, or an empty one', () => {
    const none = {
      description_translations: null,
      sample_persona_translations: null,
    };
    expect(loadSeedTranslations(root, written)).toEqual(none);
    fs.mkdirSync(path.join(root, 'i18n'));
    expect(loadSeedTranslations(root, written)).toEqual(none);
  });

  it('collects the descriptions by locale, and a file without a description adds none', () => {
    put('es.json', { description: 'Limpio' });
    put('fr.json', { description: 'Propre' });
    put('de.json', {});

    expect(loadSeedTranslations(root, null)).toEqual({
      description_translations: { es: 'Limpio', fr: 'Propre' },
      sample_persona_translations: null,
    });
  });

  it('stores a translated persona as the stored persona with the translated cv, photo as in the English', () => {
    put('es.json', { description: 'Limpio', persona: { cv: translatedCv } });

    const { sample_persona_translations } = loadSeedTranslations(root, written);

    expect(sample_persona_translations).toEqual({
      es: { cv: translatedCv, photo: SECOND.id },
    });
  });

  it('keeps the photo data of a persona with its own photo', () => {
    const stored = {
      cv: MAYA.cv,
      photo_data: 'data:image/webp;base64,AAAA',
      photo_source: {
        page: 'https://unsplash.com/photos/a-woman-smiling-Ab12_x',
        image: 'https://images.unsplash.com/photo-1234-abcd?w=600',
        photographer: 'Jane Doe',
      },
    };
    put('pt.json', { persona: { cv: translatedCv } });

    expect(
      loadSeedTranslations(root, stored).sample_persona_translations,
    ).toEqual({ pt: { ...stored, cv: translatedCv } });
  });

  it('refuses a persona for a template without a written persona', () => {
    put('es.json', { persona: { cv: translatedCv } });

    expect(() => loadSeedTranslations(root, null)).toThrow(
      /only for a template with a written persona/,
    );
    expect(() => loadSeedTranslations(root, { persona: MAYA.id })).toThrow(
      /only for a template with a written persona/,
    );
  });

  it('names the problems of a persona that is not a full persona cv', () => {
    const { skills: _skills, ...incomplete } = translatedCv;
    put('es.json', { persona: { cv: incomplete } });

    expect(() => loadSeedTranslations(root, written)).toThrow(
      /i18n\/es\.json: persona is not valid[\s\S]*skills/,
    );
  });

  it.each([
    ['a file that is no site language', 'xx.json', {}],
    ['English', 'en.json', { description: 'x' }],
    ['a file that is no language at all', 'notes.txt', {}],
    ['a key it does not use', 'es.json', { descripcion: 'x' }],
    ['a blank description', 'es.json', { description: '  ' }],
    ['a description that is no text', 'es.json', { description: 4 }],
    ['a persona without a cv', 'es.json', { persona: { summary: 'x' } }],
    ['a file that is no object', 'es.json', ['x']],
  ])('throws on %s', (_name, file, value) => {
    put(file, value);

    expect(() => loadSeedTranslations(root, written)).toThrow(/i18n/);
  });

  it('throws on a file that is not JSON', () => {
    fs.mkdirSync(path.join(root, 'i18n'));
    fs.writeFileSync(path.join(root, 'i18n', 'es.json'), '{ nope');

    expect(() => loadSeedTranslations(root, null)).toThrow(/not valid JSON/);
  });
});
