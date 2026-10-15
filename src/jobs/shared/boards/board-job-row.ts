import { createHash } from 'crypto';
import { wellFormedText } from '../postings/listing-normalizers';
import { matchWordSet } from '../providers/feed-search.util';
import type { BoardJobInput } from './readers/board-reader';

/**
 * One `board_jobs` row as the store writes it (JSON for
 * `jsonb_to_recordset`): dates as ISO strings, every listing field without
 * a column of its own in `details`.
 */
export interface BoardJobRow {
  external_id: string;
  title: string;
  /** The job's own company name; null when its feed names none. */
  company: string | null;
  url: string;
  location: string;
  is_remote: boolean;
  remote_scope: string | null;
  location_restrictions: string[];
  country: string | null;
  posted_at: string | null;
  source_updated_at: string | null;
  office_names: string[];
  details: Record<string, unknown>;
  description: string | null;
  search_words: string[];
  row_hash: string;
}

/** Listing fields stored in columns of their own, or not stored. */
const COLUMN_FIELDS = new Set([
  'id',
  'title',
  'company',
  'description',
  'url',
  'location',
  'isRemote',
  'remoteScope',
  'locationRestrictions',
  'country',
  'postedDate',
  'source',
]);

/**
 * The row of `input`. `row_hash` is the SHA-1 of everything stored but the
 * description and the match words (which follow from the title): equal
 * for an unchanged job, so its row is not written again. It covers the
 * Greenhouse `updated_at` and offices too, so a bulk edit or new offices
 * rewrite the row.
 */
export function boardJobRow(input: BoardJobInput): BoardJobRow {
  const { listing } = input;
  const details: Record<string, unknown> = {};
  for (const key of Object.keys(listing).sort()) {
    const value = (listing as unknown as Record<string, unknown>)[key];
    if (!COLUMN_FIELDS.has(key) && value !== undefined) {
      details[key] = storableValue(value);
    }
  }
  const title = storableText(listing.title);
  const row: Omit<BoardJobRow, 'row_hash'> = {
    external_id: storableText(listing.id),
    title,
    company: storableText(listing.company) || null,
    url: storableText(listing.url),
    location: storableText(listing.location),
    is_remote: listing.isRemote === true,
    remote_scope: listing.remoteScope ?? null,
    location_restrictions: (listing.locationRestrictions ?? []).map(
      storableText,
    ),
    country: listing.country == null ? null : storableText(listing.country),
    posted_at: isoOrNull(listing.postedDate),
    source_updated_at: isoOrNull(input.sourceUpdatedAt),
    office_names: input.officeNames.map(storableText),
    details,
    description:
      input.description === null ? null : storableText(input.description),
    search_words: [...matchWordSet(title)],
  };
  const hashed = [
    row.title,
    row.company,
    row.url,
    row.location,
    row.is_remote,
    row.remote_scope,
    row.location_restrictions,
    row.country,
    row.posted_at,
    row.details,
    row.source_updated_at,
    row.office_names,
  ];
  return {
    ...row,
    row_hash: createHash('sha1').update(JSON.stringify(hashed)).digest('hex'),
  };
}

/** A valid date as an ISO string; null otherwise. */
function isoOrNull(date: Date | null | undefined): string | null {
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/**
 * `text` as the database takes it: without NUL characters, which Postgres
 * text cannot hold, and with every lone surrogate as U+FFFD
 * ({@link wellFormedText}).
 */
export function storableText(text: string): string {
  return wellFormedText(
    text.includes('\u0000') ? text.split('\u0000').join('') : text,
  );
}

/** A listing value for `details`: dates as ISO strings, every text storable. */
function storableValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return storableText(value);
  }
  if (value instanceof Date) {
    return isoOrNull(value);
  }
  if (Array.isArray(value)) {
    return value.map(storableValue);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, storableValue(item)]),
    );
  }
  return value;
}
