import type { TemplateCheckReport } from '../template-check.service';

/** One template's result. Holds no owner, name, CV data or markup. */
export interface CheckRow {
  id: string;
  seeded: boolean;
  isPublic: boolean;
  /** Set when the check itself could not run on this template. */
  checkError?: string;
  report?: TemplateCheckReport;
}

/** Names of the CV fields the template does not show and edit. */
export function missingFields(report: TemplateCheckReport): string[] {
  return report.fields.filter((f) => f.status !== 'ok').map((f) => f.path);
}

export function formatRow(row: CheckRow): string {
  const kind = `${row.seeded ? 'seeded' : 'user'} ${row.isPublic ? 'public' : 'private'}`;
  if (!row.report) return `${row.id} ${kind} CHECK FAILED: ${row.checkError}`;
  const { report } = row;
  const missing = missingFields(report);
  const invalid = report.deleteTargets.invalid.length;
  return (
    `${row.id} ${kind} ${report.passed ? 'passed' : 'failed'}` +
    (missing.length > 0 ? ` missing: ${missing.join(', ')}` : '') +
    (report.photo !== 'none' && report.photo !== 'ok'
      ? ` photo: ${report.photo}`
      : '') +
    (invalid > 0
      ? ` delete targets: ${invalid} of ${report.deleteTargets.total} invalid`
      : '') +
    (report.scripts > 0 ? ` scripts: ${report.scripts}` : '') +
    (report.emptyCvRenders ? '' : ' throws on an empty CV') +
    (report.renderError ? ' (does not render)' : '')
  );
}

export function summarize(rows: CheckRow[], top = 10): string {
  const checked = rows.filter((r) => r.report);
  const passed = checked.filter((r) => r.report?.passed).length;
  const counts = new Map<string, number>();
  for (const row of checked) {
    for (const path of row.report ? missingFields(row.report) : []) {
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  const commonest = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top);
  const renderErrors = checked.filter((r) => r.report?.renderError);
  const unchecked = rows.filter((r) => !r.report);

  return [
    '--- Summary ---',
    `Templates: ${rows.length}`,
    `Passed: ${passed}`,
    `Failed: ${checked.length - passed}`,
    `Most commonly missing fields: ${
      commonest.length > 0
        ? commonest.map(([path, n]) => `${path} (${n})`).join(', ')
        : 'none'
    }`,
    `Render errors: ${renderErrors.length}${
      renderErrors.length > 0
        ? ` (${renderErrors.map((r) => r.id).join(', ')})`
        : ''
    }`,
    `Could not be checked at all: ${unchecked.length}${
      unchecked.length > 0 ? ` (${unchecked.map((r) => r.id).join(', ')})` : ''
    }`,
  ].join('\n');
}

/**
 * 1 when no template could be checked at all, which means the check itself is
 * broken (no Chrome, or --save cannot write). Templates that merely fail the
 * check are findings, not errors.
 */
export function exitCodeFor(rows: CheckRow[]): number {
  return rows.length > 0 && rows.every((r) => !r.report) ? 1 : 0;
}
