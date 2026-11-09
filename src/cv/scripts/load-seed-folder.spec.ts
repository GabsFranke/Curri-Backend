import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadSeedFolder } from '../../../prisma/seed_data/load-seed-folder';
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
    // prisma/seed_data in miniature: the loader, and templates/<name>/
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-data-'));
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
