import * as fs from 'fs';
import * as path from 'path';
import { SectionValidationService } from './section-validation.service';
import { AutoFixService } from './auto-fix.service';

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

describe('Seed templates pass section validation', () => {
  const autoFix = new AutoFixService();
  const validator = new SectionValidationService(autoFix);

  it('finds seed templates', () => {
    expect(seedKeys.length).toBeGreaterThan(0);
  });

  describe.each(seedKeys)('%s', (seedKey) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(templatesDir, seedKey, 'index.ts')) as Record<
      string,
      { sections: Record<string, string> }
    >;
    const data = Object.values(mod).find((v) => v && v.sections);
    const sections = Object.entries(data?.sections ?? {});

    it('has sections', () => {
      expect(sections.length).toBeGreaterThan(0);
    });

    it.each(sections)(
      'section "%s" has zero validation errors',
      (name, html) => {
        // Same pipeline as TemplateSectionService: autoFix, then validate
        const fixed = autoFix.autoFix(html, name).html;
        const result = validator.validateSection(name, fixed);
        expect(result.errors).toEqual([]);
      },
    );
  });
});
