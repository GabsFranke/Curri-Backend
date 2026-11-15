import * as fs from 'fs';
import * as path from 'path';
import { loadSeedTranslations } from '../../prisma/seed_data/load-seed-folder';
import { SAMPLE_PERSONAS } from './sample-cv/sample-cv';
import {
  checkPersonaPhoto,
  parseStoredPersona,
} from './sample-cv/template-persona';

const seedDataDir = path.join(__dirname, '..', '..', 'prisma', 'seed_data');
const templatesDir = path.join(seedDataDir, 'templates');
const stylesDir = path.join(seedDataDir, 'styles');

const seedKeys = fs
  .readdirSync(templatesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => fs.existsSync(path.join(templatesDir, name, 'index.ts')));

interface SeedInfo {
  seed_key: string;
  styleIds: string[];
  is_public: boolean;
  sample_persona?: unknown;
}

const loadSeed = (key: string): SeedInfo => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(templatesDir, key, 'index.ts')) as Record<
    string,
    SeedInfo | undefined
  >;
  const seed = Object.values(mod).find((v) => v && v.seed_key);
  if (!seed) throw new Error(`No template data exported by seed ${key}`);
  return seed;
};

// prisma/seed.ts logs an unknown style and drops it, and a seed that is not
// public has no owner, so nobody sees it: both fail quietly without this.
describe('seed folders', () => {
  it('finds the seeds', () => {
    expect(seedKeys.length).toBeGreaterThanOrEqual(12);
  });

  describe.each(seedKeys)('%s', (key) => {
    const seed = loadSeed(key);

    it('has a seed_key equal to its folder name', () => {
      expect(seed.seed_key).toBe(key);
    });

    it('has at least one style', () => {
      expect(seed.styleIds.length).toBeGreaterThanOrEqual(1);
    });

    it('has a style file for every style id', () => {
      const missing = seed.styleIds.filter(
        (id) => !fs.existsSync(path.join(stylesDir, `${id}.json`)),
      );
      expect(missing).toEqual([]);
    });

    it('is public', () => {
      expect(seed.is_public).not.toBe(false);
    });

    // A persona the seed writes that is bad would be read as none, quietly
    it('has a valid sample persona, or none', () => {
      if (seed.sample_persona == null) return;
      expect(parseStoredPersona(seed.sample_persona)).not.toBeNull();
    });

    // The seed reads i18n/ only when it runs, and leaves out a template whose translations throw
    it('has translations the seed can read, or none', () => {
      const persona =
        seed.sample_persona == null
          ? null
          : parseStoredPersona(seed.sample_persona);
      expect(() =>
        loadSeedTranslations(path.join(templatesDir, key), persona),
      ).not.toThrow();
    });

    it('names only built-in personas', () => {
      const stored = seed.sample_persona as
        { persona?: string; photo?: string } | null | undefined;
      const ids = [stored?.persona, stored?.photo].filter(
        (id): id is string => id !== undefined,
      );
      const known = SAMPLE_PERSONAS.map((persona) => persona.id);
      expect(ids.filter((id) => !known.includes(id))).toEqual([]);
    });

    it('has a persona.webp that passes the photo check, if it has one', async () => {
      const file = path.join(templatesDir, key, 'persona.webp');
      if (!fs.existsSync(file)) return;
      expect(await checkPersonaPhoto(fs.readFileSync(file))).toEqual([]);
    });

    it('keeps persona.webp and the photo in its sample persona together', () => {
      const hasFile = fs.existsSync(
        path.join(templatesDir, key, 'persona.webp'),
      );
      const stored = seed.sample_persona as { photo_data?: string } | null;
      expect(hasFile).toBe(stored?.photo_data !== undefined);
    });
  });
});
