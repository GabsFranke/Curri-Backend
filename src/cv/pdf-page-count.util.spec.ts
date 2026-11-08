import * as fs from 'fs';
import * as path from 'path';
import { countPdfPages } from './pdf-page-count.util';

// pdf-parse is CommonJS, loaded the same way as in template-preview.service.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getText: () => Promise<{ total: number }>;
    destroy: () => Promise<void>;
  };
};

const samplesDir = path.join(process.cwd(), 'samples');
const samplePdfs = fs
  .readdirSync(samplesDir)
  .filter((name) => name.endsWith('.pdf'));

describe('countPdfPages', () => {
  it('finds sample PDFs to check', () => {
    expect(samplePdfs.length).toBeGreaterThan(0);
  });

  // Against pdf.js, not fixed numbers: samples are regenerated when a template changes
  it.each(samplePdfs)(
    'counts the pages of samples/%s as pdf.js does',
    async (name) => {
      const data = fs.readFileSync(path.join(samplesDir, name));
      const parser = new PDFParse({ data });
      try {
        const { total } = await parser.getText();
        expect(countPdfPages(data)).toBe(total);
      } finally {
        await parser.destroy();
      }
    },
  );

  it('does not count the page tree, and reads a space after /Type', () => {
    const pdf = Buffer.from(
      '<< /Type /Pages /Count 2 >> << /Type /Page >> << /Type/Page /Parent 1 0 R >> << /Type /PageLabels >>',
      'latin1',
    );

    expect(countPdfPages(pdf)).toBe(2);
  });

  it('is zero for something that is not a PDF', () => {
    expect(countPdfPages(Buffer.from('hello'))).toBe(0);
  });
});
