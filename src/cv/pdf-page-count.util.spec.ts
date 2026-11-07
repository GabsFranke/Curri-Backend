import * as fs from 'fs';
import * as path from 'path';
import { countPdfPages } from './pdf-page-count.util';

const sample = (name: string) =>
  fs.readFileSync(path.join(process.cwd(), 'samples', name));

describe('countPdfPages', () => {
  it('counts the pages of committed sample PDFs', () => {
    expect(countPdfPages(sample('strata.pdf'))).toBe(5);
    expect(countPdfPages(sample('prism.pdf'))).toBe(4);
  });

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
