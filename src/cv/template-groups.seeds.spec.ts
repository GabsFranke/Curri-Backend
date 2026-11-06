import * as fs from 'fs';
import * as path from 'path';
import { hasPhotoSpot } from './template-binder';
import { groupsOfTemplate } from './template-groups';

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

describe('seeded templates and the gallery groups', () => {
  it('finds the seeds', () => {
    expect(seedKeys.length).toBeGreaterThan(0);
  });

  it.each(seedKeys)('%s belongs to at least one group', (seedKey) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(templatesDir, seedKey, 'index.ts')) as Record<
      string,
      Record<string, unknown>
    >;
    const data = Object.entries(mod).find(
      ([key, value]) => key !== 'default' && typeof value === 'object',
    )?.[1] as {
      styleIds?: string[];
      layout_html?: string;
      sections?: Record<string, string>;
    };

    // The same inputs the seed script uses
    const groups = groupsOfTemplate({
      styleIds: data.styleIds ?? [],
      has_photo_spot: hasPhotoSpot(data.layout_html ?? '', data.sections ?? {}),
    });

    expect(groups.length).toBeGreaterThan(0);
  });
});
