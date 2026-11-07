/**
 * The number of pages in a PDF buffer: its /Type /Page objects. The page tree
 * is /Type /Pages and is not counted. A PDF with its page objects packed into
 * compressed object streams would count as zero; Chrome does not write those.
 */
export function countPdfPages(pdf: Buffer): number {
  return pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g)?.length ?? 0;
}
