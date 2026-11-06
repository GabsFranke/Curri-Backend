import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import {
  CV_FIELD_PATHS,
  CV_LEAF_FIELDS,
  CV_PHOTO_FIELD,
  CV_SECTION_KEYS,
} from './cv-fields';

/**
 * Pure parts of the template check: the fixture every template is rendered
 * with, and the rules that turn what Chrome saw into a status per field.
 * No NestJS and no Chrome here, so they can be unit tested.
 */

/** The width a CV page is laid out at, in CSS pixels (A4 at 96 dpi). */
export const CHECK_PAGE_WIDTH = 794;

export type FieldStatus =
  'ok' | 'not_editable' | 'hidden' | 'link_only' | 'missing';

/** What Chrome saw for one instance of a value in a text node. */
export interface Observation {
  visible: boolean;
  /** data-path of the closest [data-editable], or null when there is none. */
  editablePath: string | null;
}

export interface ExpectedValue {
  /** The field with `*` for list indexes, as in CV_LEAF_FIELDS. */
  field: string;
  /** The concrete path of this value, such as awards.1.description. */
  path: string;
}

export interface CheckFixture {
  data: Record<string, unknown>;
  /** Unique value to what it was written to. */
  expected: Record<string, ExpectedValue>;
}

/**
 * What the check found of the photo spot. `none`: the template prints no
 * photo. `ok`: every photo can be seen and edited. The rest fail the check.
 */
export type PhotoStatus =
  'none' | 'ok' | 'hidden' | 'covered' | 'not_editable' | 'as_text';

export interface FieldReport {
  path: string;
  status: FieldStatus;
  /** For not_editable: the data-path found instead, absent when there was none. */
  found?: string;
}

/** What the client needs of a stored check report. */
export interface TemplateCheckSummary {
  /** Fields that are not on the page, cannot be seen, or are only in a link. */
  missing_fields: string[];
  /** Fields that are shown but cannot be edited. */
  not_editable_fields: string[];
  photo: PhotoStatus;
  render_failed: boolean;
}

/** Lower case, because a template may apply toLowerCase to a value. */
const valueFor = (n: number) => `qa${String(n).padStart(4, '0')}q`;

/** Matches the values above in page text. */
export const VALUE_PATTERN = 'qa\\d{4}q';

/** Writes a value at the path, two items in each list, and records it. */
function fill(
  node: Record<string, unknown>,
  parts: string[],
  field: string,
  trail: string[],
  next: () => string,
  expected: Record<string, ExpectedValue>,
): void {
  const [head, ...rest] = parts;
  const keys = head === '*' ? ['0', '1'] : [head];
  for (const key of keys) {
    const here = [...trail, key];
    if (rest.length === 0) {
      const value = next();
      node[key] = value;
      expected[value] = { field, path: here.join('.') };
    } else {
      node[key] ??= rest[0] === '*' ? [] : {};
      fill(
        node[key] as Record<string, unknown>,
        rest,
        field,
        here,
        next,
        expected,
      );
    }
  }
}

let cachedFixture: CheckFixture | null = null;

/**
 * A CV with a unique value in every leaf field, two items in each list. Every
 * section is visible and has its default title. Computed once; callers must
 * not change it.
 */
export function buildCheckFixture(): CheckFixture {
  if (cachedFixture) return cachedFixture;
  const data: Record<string, unknown> = {
    section_visibility: Object.fromEntries(
      CV_SECTION_KEYS.map((key) => [key, true]),
    ),
    section_metadata: DEFAULT_PLACEHOLDER_DATA.section_metadata,
    section_order: [],
  };
  const expected: Record<string, ExpectedValue> = {};
  let n = 0;
  const next = () => valueFor(++n);
  for (const field of CV_LEAF_FIELDS) {
    fill(data, field.split('.'), field, [], next, expected);
  }
  // Not in `expected`: it is a picture, not a value to find in text
  const aboutMe = data.about_me as Record<string, unknown>;
  aboutMe.photo = PLACEHOLDER_PHOTO;
  cachedFixture = { data, expected };
  return cachedFixture;
}

/** An empty CV: nothing in any field, every section switched on. */
export function buildEmptyCv(): Record<string, unknown> {
  return {
    section_visibility: Object.fromEntries(
      CV_SECTION_KEYS.map((key) => [key, true]),
    ),
    section_order: [],
  };
}

/**
 * Status of one value. Every instance must be visible and inside the
 * [data-editable] of its exact path. A value found only in a link address is
 * link_only.
 */
export function classifyValue(
  expectedPath: string,
  observations: Observation[],
  inLink: boolean,
): { status: FieldStatus; found?: string } {
  if (observations.length === 0) {
    return { status: inLink ? 'link_only' : 'missing' };
  }
  if (observations.some((o) => !o.visible)) return { status: 'hidden' };
  const wrong = observations.find((o) => o.editablePath !== expectedPath);
  if (wrong) {
    return {
      status: 'not_editable',
      found: wrong.editablePath ?? undefined,
    };
  }
  return { status: 'ok' };
}

/** Worst first: a field is as good as its worst value. */
const SEVERITY: FieldStatus[] = [
  'missing',
  'hidden',
  'not_editable',
  'link_only',
  'ok',
];

export function worstOf(results: { status: FieldStatus; found?: string }[]): {
  status: FieldStatus;
  found?: string;
} {
  let worst: { status: FieldStatus; found?: string } = { status: 'ok' };
  for (const result of results) {
    if (SEVERITY.indexOf(result.status) < SEVERITY.indexOf(worst.status)) {
      worst = result;
    }
  }
  return worst;
}

/**
 * One instruction an author can act on, or null for a field that is ok. The
 * app adds the editing attributes itself, so no message asks for them.
 */
export function failureMessage(report: FieldReport): string | null {
  switch (report.status) {
    case 'ok':
      return null;
    case 'missing':
      return `${report.path} is not on the page. Print it with a {{field}} in the layout or in its section (a list field goes inside the {{#each}} of its list) and check the name against data-paths.md`;
    case 'hidden':
      return `${report.path} is on the page but cannot be seen (zero size, visibility hidden, transparent or off the page). Change the CSS that hides it`;
    case 'link_only':
      return `${report.path} only appears inside a link address. Print it as the text of the link too`;
    case 'not_editable':
      return report.found
        ? `${report.path} is shown inside an element that edits "${report.found}" instead. The app wires each field from its {{expression}}, so one of these happened: the template has a data-editable or data-path of its own around it (remove it), it uses joinArray (which writes its own path), or the app wired it under the other field because of how this layout nests them. Print ${report.path} in its own element, outside the one that edits "${report.found}"`
        : `${report.path} is shown but cannot be edited. Print it as its own plain {{field}} in the text of an element: not as one of two values in one helper such as {{formatDate start end}} (print each date on its own), and not inside a {{#with}} or {{#each}} over a helper call such as findByProperty`;
  }
}

/** One instruction for a photo status that fails the check, null for none and ok. */
export function photoFailureMessage(status: PhotoStatus): string | null {
  switch (status) {
    case 'none':
    case 'ok':
      return null;
    case 'hidden':
      return `The photo (${CV_PHOTO_FIELD}) is on the page but cannot be seen (zero size, display none, visibility hidden, transparent or off the page). Give the <img> a width and a height in CSS and do not hide it`;
    case 'covered':
      return `The photo (${CV_PHOTO_FIELD}) is covered by another element that would take a click on it, or cut off by a box around it (a fixed height with overflow hidden, for example). Remove the overlay or give it pointer-events: none, or let the box grow`;
    case 'not_editable':
      return `The photo (${CV_PHOTO_FIELD}) is shown but cannot be edited. Write the image as <img src="{{${CV_PHOTO_FIELD}}}"> (a class is fine) with no data-path or other editing attribute of its own`;
    case 'as_text':
      return `The photo (${CV_PHOTO_FIELD}) is printed as text or used outside an <img src>. Use it only as <img src="{{${CV_PHOTO_FIELD}}}">`;
  }
}

/**
 * The message for list items that cannot be deleted: their marker carries a
 * path that is not a CV list item.
 */
export function deleteTargetMessage(invalid: string[], total: number): string {
  const shown = [...new Set(invalid)].slice(0, 5);
  return `${invalid.length} of ${total} list items cannot be deleted by the user (${shown.join(', ')}). The app marks each item of an {{#each}} itself, so one of these happened: a list item has a data-deletable-item or data-path of its own (remove it), the loop is over something that is not a list of the CV, or the app marked a field inside the item because the loop body has text or a value beside its element or more than one element. Keep each list item a single element that holds everything the item prints`;
}

const PHOTO_STATUSES: readonly string[] = [
  'none',
  'ok',
  'hidden',
  'covered',
  'not_editable',
  'as_text',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The part of a stored check report the client needs, or null when there is
 * none. A report stored before the photo check existed has no photo field.
 */
export function summarizeCheck(report: unknown): TemplateCheckSummary | null {
  if (!isRecord(report)) return null;
  const fields = (Array.isArray(report.fields) ? report.fields : []).filter(
    (f): f is { path: string; status: string } =>
      isRecord(f) && typeof f.path === 'string' && typeof f.status === 'string',
  );
  const photo = report.photo;
  return {
    missing_fields: fields
      .filter((f) => ['missing', 'hidden', 'link_only'].includes(f.status))
      .map((f) => f.path),
    not_editable_fields: fields
      .filter((f) => f.status === 'not_editable')
      .map((f) => f.path),
    photo:
      typeof photo === 'string' && PHOTO_STATUSES.includes(photo)
        ? (photo as PhotoStatus)
        : 'none',
    render_failed: Boolean(report.renderError),
  };
}

/** What formatCheckReport reads of a report. */
export interface ReportToFormat {
  passed: boolean;
  photo: PhotoStatus;
  missing: string[];
  overflowPx: number;
}

/** A check report as the text of a file Curri reads. */
export function formatCheckReport(report: ReportToFormat): string {
  const lines: string[] = [];
  if (report.passed) {
    lines.push('# Template check: passed', '');
    lines.push('Every field shows on the page and can be edited.');
    if (report.photo === 'ok') {
      lines.push('The photo spot works: the photo shows and can be replaced.');
    }
  } else {
    lines.push('# Template check: not passed', '');
    lines.push(
      'Fix each of these, write the files again, then read this file again.',
      '',
    );
    for (const message of report.missing) lines.push(`- ${message}`);
  }
  if (report.overflowPx > 0) {
    lines.push(
      '',
      `Warning: the page is ${report.overflowPx} px wider than the ${CHECK_PAGE_WIDTH} px A4 page. Narrow the layout so nothing sticks out.`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Every list item path, indexes as `*`: experience.*, experience.*.highlights.* */
const ITEM_PATTERNS: ReadonlySet<string> = (() => {
  const items = new Set<string>();
  for (const path of CV_FIELD_PATHS) {
    const parts = path.split('.');
    parts.forEach((part, i) => {
      if (part === '*') items.add(parts.slice(0, i + 1).join('.'));
    });
  }
  return items;
})();

/** True for a concrete item path such as experience.1.highlights.0. */
export function isRealItemPath(path: string | null): boolean {
  if (!path) return false;
  const pattern = path
    .split('.')
    .map((part) => (/^\d+$/.test(part) ? '*' : part))
    .join('.');
  return ITEM_PATTERNS.has(pattern);
}
