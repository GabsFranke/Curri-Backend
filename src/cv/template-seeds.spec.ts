import * as fs from 'fs';
import * as path from 'path';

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
  });
});
