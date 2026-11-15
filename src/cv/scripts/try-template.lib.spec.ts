import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import { PLACEHOLDER_PHOTO } from '../constants/placeholder-photo';
import { SAMPLE_PERSONAS } from '../sample-cv/sample-cv';
import { toStoredPersona } from '../sample-cv/template-persona';
import {
  loadSeedFolder,
  loadSeedTranslations,
} from '../../../prisma/seed_data/load-seed-folder';
import {
  clearPngs,
  formatTryResult,
  hasPhotoSource,
  listSeedFolders,
  parseArgs,
  productionRefusal,
  readCvFile,
  readTemplateFolder,
  validateTemplateJson,
  writePages,
  writeSeedFolderFiles,
} from './try-template.lib';

const valid = {
  slug: 'ward-round',
  name: 'Ward Round',
  description: 'A calm CV for clinical roles.',
  brief: 'Clinical roles, two pages.',
  styles: ['classic', 'elegant'],
};
const knownStyles = ['classic', 'elegant', 'modern'];

const problemsOf = (raw: unknown, seeds: string[] = ['facet']) => {
  const result = validateTemplateJson(raw, seeds, knownStyles);
  return 'problems' in result ? result.problems : [];
};

describe('validateTemplateJson', () => {
  it('accepts a good template.json', () => {
    expect(validateTemplateJson(valid, ['facet'], knownStyles)).toEqual({
      template: valid,
    });
  });

  it.each<string | number>([
    'Upper',
    '1abc',
    'a',
    'has_underscore',
    'a'.repeat(62),
    7,
  ])('refuses the slug %p', (slug) => {
    expect(problemsOf({ ...valid, slug }).join('\n')).toContain('slug');
  });

  it('accepts the shortest and the longest slug', () => {
    expect(problemsOf({ ...valid, slug: 'ab' })).toEqual([]);
    expect(problemsOf({ ...valid, slug: `a${'b'.repeat(60)}` })).toEqual([]);
  });

  it('refuses a slug that is already a seed folder', () => {
    const problems = problemsOf({ ...valid, slug: 'facet' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('already a seed folder');
  });

  it.each([
    ['name', '', 'name'],
    ['name', 'x'.repeat(61), 'name'],
    ['name', 5, 'name'],
    ['description', '', 'description'],
    ['description', 'x'.repeat(301), 'description'],
    ['brief', '', 'brief'],
    ['brief', 'x'.repeat(501), 'brief'],
  ])('refuses %s of %p', (key, value, mentioned) => {
    const problems = problemsOf({ ...valid, [key]: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(mentioned);
  });

  it('accepts the longest name, description and brief', () => {
    expect(
      problemsOf({
        ...valid,
        name: 'x'.repeat(60),
        description: 'x'.repeat(300),
        brief: 'x'.repeat(500),
      }),
    ).toEqual([]);
  });

  it.each([
    [[]],
    [['classic', 'classic']],
    [['classic', 'elegant', 'modern', 'a', 'b', 'c', 'd']],
    [[3]],
    ['classic'],
    [undefined],
  ])('refuses the styles %p', (styles) => {
    expect(problemsOf({ ...valid, styles }).length).toBeGreaterThan(0);
  });

  it('accepts 6 styles', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(
      validateTemplateJson({ ...valid, styles: six }, [], six),
    ).toHaveProperty('template');
  });

  it('names an unknown style id', () => {
    const problems = problemsOf({ ...valid, styles: ['classic', 'clasic'] });
    expect(problems).toEqual(['unknown style ids: clasic']);
  });

  it('names every problem at once', () => {
    const problems = problemsOf({
      slug: 'Bad Slug',
      name: '',
      description: '',
      brief: '',
      styles: ['nope'],
    });
    expect(problems).toHaveLength(5);
  });

  it('refuses what is not an object', () => {
    expect(problemsOf(null)).toHaveLength(1);
    expect(problemsOf([])).toHaveLength(1);
  });
});

describe('productionRefusal', () => {
  it('refuses with NODE_ENV=production', () => {
    expect(productionRefusal({ NODE_ENV: 'production' })).toContain(
      'NODE_ENV=production',
    );
  });

  it.each(['development', 'staging', 'test', undefined])(
    'lets %p through',
    (env) => {
      expect(productionRefusal({ NODE_ENV: env })).toBeNull();
    },
  );
});

describe('parseArgs', () => {
  const base = [
    'folder',
    '--user',
    'auth0|u1',
    '--out',
    'o',
    '--seed-out',
    's',
  ];

  it('reads the folder and options', () => {
    expect(parseArgs(base)).toEqual({
      args: {
        folder: 'folder',
        user: 'auth0|u1',
        out: 'o',
        seedOut: 's',
        cvs: [],
      },
    });
  });

  it('reads each --cv name=file, splitting at the first =', () => {
    const parsed = parseArgs([
      ...base,
      '--cv',
      'sparse=cv/sparse.json',
      '--cv',
      'long_1=C:\\a=b\\long.json',
    ]);
    expect(parsed).toMatchObject({
      args: {
        cvs: [
          { name: 'sparse', file: 'cv/sparse.json' },
          { name: 'long_1', file: 'C:\\a=b\\long.json' },
        ],
      },
    });
  });

  it('takes options before the folder too', () => {
    expect(
      parseArgs(['--user', 'u', '--out', 'o', '--seed-out', 's', 'folder']),
    ).toMatchObject({ args: { folder: 'folder' } });
  });

  it.each([
    ['no folder', ['--user', 'u', '--out', 'o', '--seed-out', 's']],
    ['two folders', ['a', ...base]],
    ['no --user', ['f', '--out', 'o', '--seed-out', 's']],
    ['no --out', ['f', '--user', 'u', '--seed-out', 's']],
    ['no --seed-out', ['f', '--user', 'u', '--out', 'o']],
    ['an option without a value', [...base, '--cv']],
    ['an option followed by an option', ['f', '--user', '--out', 'o']],
    ['an unknown option', [...base, '--force']],
    ['--user twice', [...base, '--user', 'again']],
    ['a --cv with no =', [...base, '--cv', 'sparse']],
    ['a --cv with no file', [...base, '--cv', 'sparse=']],
    ['a --cv with no name', [...base, '--cv', '=file.json']],
    ['a --cv name with a slash', [...base, '--cv', 'a/b=file.json']],
    ['the name sample', [...base, '--cv', 'sample=file.json']],
    ['the name persona', [...base, '--cv', 'persona=file.json']],
    ['a --cv name twice', [...base, '--cv', 'a=1.json', '--cv', 'a=2.json']],
  ])('refuses %s', (_label, argv) => {
    expect(parseArgs(argv)).toHaveProperty('error');
  });
});

describe('formatTryResult', () => {
  it('prints one TRY_RESULT line in a fixed key order', () => {
    const line = formatTryResult({
      passed: true,
      id: '0b1f0d52-0000-4000-8000-000000000000',
      slug: 'ward-round',
      name: 'Ward "Round"',
      pages: { sample: 2, sparse: 1 },
    });
    expect(line).toBe(
      'TRY_RESULT {"passed":true,"id":"0b1f0d52-0000-4000-8000-000000000000","slug":"ward-round","name":"Ward \\"Round\\"","pages":{"sample":2,"sparse":1}}',
    );
    expect(line).not.toContain('\n');
  });

  it('prints a null id and no pages for a failure', () => {
    expect(
      formatTryResult({
        passed: false,
        id: null,
        slug: '',
        name: '',
        pages: {},
      }),
    ).toBe(
      'TRY_RESULT {"passed":false,"id":null,"slug":"","name":"","pages":{}}',
    );
  });
});

describe('files', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'try-template-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const put = (file: string, content = file) => {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  it('lists seed folders, not files, and none when the folder is missing', () => {
    put('facet/index.ts');
    put('README.md');
    expect(listSeedFolders(dir)).toEqual(['facet']);
    expect(listSeedFolders(path.join(dir, 'nope'))).toEqual([]);
  });

  describe('readTemplateFolder', () => {
    it('orders the files for the write service', () => {
      put('template.json', JSON.stringify(valid));
      for (const file of [
        'styles.css',
        'sections/summary.css',
        'sections/experience.hbs',
        'layout.hbs',
        'variables.json',
        'sections/summary.hbs',
        'sections/notes.txt',
      ]) {
        put(file);
      }
      const folder = readTemplateFolder(dir);
      expect(folder.problems).toEqual([]);
      expect(folder.templateJson).toEqual(valid);
      expect(folder.files.map((f) => f.file)).toEqual([
        'variables.json',
        'layout.hbs',
        'sections/experience.hbs',
        'sections/summary.hbs',
        'styles.css',
        'sections/summary.css',
        'sections/notes.txt',
      ]);
    });

    it('writes a 3D template scene.js right after variables.json, whose scene group it bakes with', () => {
      put('template.json', JSON.stringify(valid));
      for (const file of ['styles.css', 'layout.hbs', 'variables.json']) {
        put(file);
      }
      put('scene.js', 'export default { spots: {} };');
      const folder = readTemplateFolder(dir);
      expect(folder.problems).toEqual([]);
      expect(folder.files.map((f) => f.file)).toEqual([
        'variables.json',
        'scene.js',
        'layout.hbs',
        'styles.css',
      ]);
      expect(folder.files[1].content).toBe('export default { spots: {} };');
    });

    it('names a missing layout.hbs, variables.json and template.json', () => {
      put('styles.css');
      const folder = readTemplateFolder(dir);
      expect(folder.problems).toEqual([
        'template.json is missing',
        'variables.json is missing',
        'layout.hbs is missing',
      ]);
      expect(folder.files.map((f) => f.file)).toEqual(['styles.css']);
    });

    describe('persona files', () => {
      const writtenWithSource = JSON.stringify({
        cv: {},
        photo_source: { page: 'p', image: 'i', photographer: 'x' },
      });

      beforeEach(() => {
        put('template.json', JSON.stringify(valid));
        put('layout.hbs');
        put('variables.json');
      });

      it('keeps persona.json and persona.webp out of the file list', () => {
        put('persona.json', writtenWithSource);
        fs.writeFileSync(path.join(dir, 'persona.webp'), Buffer.from([1, 2]));
        const folder = readTemplateFolder(dir);
        expect(folder.problems).toEqual([]);
        expect(folder.personaJson).toBe(writtenWithSource);
        expect(folder.personaPhoto).toEqual(Buffer.from([1, 2]));
        expect(folder.files.map((f) => f.file)).toEqual([
          'variables.json',
          'layout.hbs',
        ]);
      });

      it('reads a persona.json of a built-in persona with no photo', () => {
        put('persona.json', '{"persona": "maya-chen"}');
        const folder = readTemplateFolder(dir);
        expect(folder.problems).toEqual([]);
        expect(folder.personaJson).toBe('{"persona": "maya-chen"}');
        expect(folder.personaPhoto).toBeUndefined();
      });

      it('has no persona fields without the files', () => {
        const folder = readTemplateFolder(dir);
        expect(folder.personaJson).toBeUndefined();
        expect(folder.personaPhoto).toBeUndefined();
      });

      it('names a persona.webp that no photo_source goes with', () => {
        fs.writeFileSync(path.join(dir, 'persona.webp'), Buffer.from([1]));
        expect(readTemplateFolder(dir).problems).toEqual([
          'persona.webp is only used with a persona.json that has a photo_source',
        ]);
        put('persona.json', '{"persona": "maya-chen"}');
        expect(readTemplateFolder(dir).problems).toEqual([
          'persona.webp is only used with a persona.json that has a photo_source',
        ]);
      });

      it('names a photo_source whose persona.webp is missing', () => {
        put('persona.json', writtenWithSource);
        expect(readTemplateFolder(dir).problems).toEqual([
          'persona.json has a photo_source, so persona.webp is missing',
        ]);
      });
    });

    it('names a template.json that is not JSON', () => {
      put('template.json', '{ nope');
      put('layout.hbs');
      put('variables.json');
      expect(readTemplateFolder(dir).problems).toEqual([
        'template.json is not valid JSON',
      ]);
    });
  });

  describe('hasPhotoSource', () => {
    it('is true only for an object with a photo_source', () => {
      expect(hasPhotoSource('{"cv": {}, "photo_source": {}}')).toBe(true);
      expect(hasPhotoSource('{"cv": {}, "photo": "maya-chen"}')).toBe(false);
      expect(hasPhotoSource('{"persona": "maya-chen"}')).toBe(false);
      expect(hasPhotoSource('{}')).toBe(false);
      expect(hasPhotoSource('[]')).toBe(false);
      expect(hasPhotoSource('{ nope')).toBe(false);
      expect(hasPhotoSource(undefined)).toBe(false);
    });
  });

  describe('writeSeedFolderFiles and the sample persona', () => {
    const seedInput = {
      name: 'Persona Test',
      description: 'd',
      styleIds: ['modern'],
      layoutHtml: '<div class="cv-container"></div>',
      globalCss: '',
      styleVariables: {},
      sections: {},
      sectionCss: {},
    };
    const written = SAMPLE_PERSONAS[0];

    it('writes a 3D template scene.js, which the seed loader reads back', () => {
      const seed = path.join(dir, 'three-d');
      const sceneJs = 'export default { spots: { cover: {} } };\n';
      writeSeedFolderFiles(seed, {
        ...seedInput,
        sceneJs,
        samplePersona: null,
      });
      expect(fs.readFileSync(path.join(seed, 'scene.js'), 'utf-8')).toBe(
        sceneJs,
      );
      expect(loadSeedFolder(seed).scene_js).toBe(sceneJs);
    });

    it('writes no persona files without a persona', () => {
      const seed = path.join(dir, 'none');
      writeSeedFolderFiles(seed, { ...seedInput, samplePersona: null });
      expect(fs.existsSync(path.join(seed, 'persona.json'))).toBe(false);
      expect(fs.existsSync(path.join(seed, 'persona.webp'))).toBe(false);
    });

    it('writes a built-in persona as persona.json only', () => {
      const seed = path.join(dir, 'builtin');
      writeSeedFolderFiles(seed, {
        ...seedInput,
        samplePersona: { persona: written.id },
      });
      expect(
        JSON.parse(fs.readFileSync(path.join(seed, 'persona.json'), 'utf-8')),
      ).toEqual({ persona: written.id });
      expect(fs.existsSync(path.join(seed, 'persona.webp'))).toBe(false);
      expect(loadSeedFolder(seed).sample_persona).toEqual({
        persona: written.id,
      });
    });

    it('writes a persona with its own photo as persona.json and persona.webp, and the loader reads it back', async () => {
      const seed = path.join(dir, 'own');
      const photo = await sharp({
        create: {
          width: 480,
          height: 600,
          channels: 3,
          background: { r: 10, g: 80, b: 160 },
        },
      })
        .webp()
        .toBuffer();
      const stored = toStoredPersona(
        {
          cv: written.cv,
          photo_source: {
            page: 'https://unsplash.com/photos/abc-123',
            image: 'https://images.unsplash.com/photo-1-x',
            photographer: 'Jane Doe',
          },
        },
        photo,
      );
      writeSeedFolderFiles(seed, { ...seedInput, samplePersona: stored });

      const file = JSON.parse(
        fs.readFileSync(path.join(seed, 'persona.json'), 'utf-8'),
      ) as Record<string, unknown>;
      expect(Object.keys(file).sort()).toEqual(['cv', 'photo_source']);
      expect(fs.readFileSync(path.join(seed, 'persona.webp'))).toEqual(photo);
      expect(loadSeedFolder(seed).sample_persona).toEqual(stored);
    });

    it('writes the translations as i18n/<lang>.json, which the seed reads back', () => {
      const seed = path.join(dir, 'translated');
      const stored = { cv: written.cv, photo: written.id };
      const spanish = { ...stored, cv: { ...written.cv, summary: 'Resumen.' } };
      writeSeedFolderFiles(seed, {
        ...seedInput,
        samplePersona: stored,
        translations: {
          description_translations: { es: 'Descripción', de: 'Beschreibung' },
          sample_persona_translations: { es: spanish },
        },
      });

      expect(fs.readdirSync(path.join(seed, 'i18n')).sort()).toEqual([
        'de.json',
        'es.json',
      ]);
      // Only the cv of a translated persona: its photo is the English one's
      expect(
        JSON.parse(
          fs.readFileSync(path.join(seed, 'i18n', 'es.json'), 'utf-8'),
        ),
      ).toEqual({ description: 'Descripción', persona: { cv: spanish.cv } });
      expect(
        JSON.parse(
          fs.readFileSync(path.join(seed, 'i18n', 'de.json'), 'utf-8'),
        ),
      ).toEqual({ description: 'Beschreibung' });
      const read = loadSeedTranslations(seed, stored);
      expect(read.description_translations).toEqual({
        es: 'Descripción',
        de: 'Beschreibung',
      });
      expect(read.sample_persona_translations?.es).toMatchObject({
        photo: written.id,
        cv: { summary: 'Resumen.' },
      });
    });

    it('writes no i18n folder without translations', () => {
      const seed = path.join(dir, 'untranslated');
      writeSeedFolderFiles(seed, {
        ...seedInput,
        samplePersona: null,
        translations: {
          description_translations: null,
          sample_persona_translations: null,
        },
      });
      expect(fs.existsSync(path.join(seed, 'i18n'))).toBe(false);
    });
  });

  describe('readCvFile', () => {
    it('adds the placeholder photo when the CV has none', () => {
      put('a.json', JSON.stringify({ about_me: { full_name: 'A' } }));
      put('b.json', JSON.stringify({ summary: 'x' }));
      expect(readCvFile(path.join(dir, 'a.json'))).toEqual({
        about_me: { full_name: 'A', photo: PLACEHOLDER_PHOTO },
      });
      expect(readCvFile(path.join(dir, 'b.json'))).toEqual({
        summary: 'x',
        about_me: { photo: PLACEHOLDER_PHOTO },
      });
    });

    it('keeps the photo it has', () => {
      put('c.json', JSON.stringify({ about_me: { photo: 'data:mine' } }));
      expect(readCvFile(path.join(dir, 'c.json')).about_me).toEqual({
        photo: 'data:mine',
      });
    });

    it('refuses a missing file, bad JSON and a non-object', () => {
      put('bad.json', '{');
      put('list.json', '[]');
      for (const file of ['missing.json', 'bad.json', 'list.json']) {
        expect(() => readCvFile(path.join(dir, file))).toThrow(file);
      }
    });
  });

  describe('clearPngs and writePages', () => {
    it('empties old PNGs, keeps anything else, and creates a missing folder', () => {
      const out = path.join(dir, 'out');
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, 'sample-1.png'), 'old');
      fs.writeFileSync(path.join(out, 'OLD.PNG'), 'old');
      fs.writeFileSync(path.join(out, 'notes.txt'), 'keep');
      clearPngs(out);
      expect(fs.readdirSync(out)).toEqual(['notes.txt']);
      clearPngs(path.join(dir, 'fresh'));
      expect(fs.existsSync(path.join(dir, 'fresh'))).toBe(true);
    });

    it('writes one numbered PNG per page', () => {
      writePages(dir, 'sparse', [Uint8Array.of(1), Uint8Array.of(2)]);
      expect(fs.readdirSync(dir).sort()).toEqual([
        'sparse-1.png',
        'sparse-2.png',
      ]);
      expect([...fs.readFileSync(path.join(dir, 'sparse-2.png'))]).toEqual([2]);
    });
  });
});
