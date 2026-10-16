import { createHash } from 'crypto';
import type { JobListing } from '../../types/job.types';
import { wellFormedText } from '../postings/listing-normalizers';
import {
  type PostingData,
  type UsdConverter,
  listingToPostingData,
} from '../postings/posting.mapper';
import type { BoardSite } from './board-sites';
import { boardDisplayName } from './board-url.util';
import type { BoardJobInput } from './readers/board-reader';

/** The board a job is written for ({@link boardPostingWrite}). */
export interface BoardPostingBoard {
  site: BoardSite;
  /** As found (case kept). */
  slug: string;
  /** The board's company name after the read that lists the job, if any. */
  companyName: string | null;
}

/** What the board index job writes for one listed job. */
export interface BoardPostingWrite {
  /**
   * Every core and derived `job_postings` column
   * ({@link listingToPostingData}); without a text from the read,
   * `description` is '' and `description_complete` false.
   */
  posting: PostingData;
  /** Whether the read gave the job's text. */
  described: boolean;
  /**
   * SHA-1 of everything the read gives but the text: the listing, the
   * resolved company, the Greenhouse `updated_at` and offices. Equal for an
   * unchanged job, so its posting is not written again.
   */
  rowHash: string;
  /** Greenhouse `updated_at`; null for the other sites. */
  sourceUpdatedAt: Date | null;
  /** Greenhouse office names the listing was mapped with. */
  officeNames: string[];
}

/** Listing fields the write maps itself; every other one goes through as read. */
const OWN_FIELDS = new Set([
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
 * The write of one job `input` that `board` lists, seen at `now`, with
 * salaries converted by `toUsd`. Pure: every derived column (seniority,
 * years, USD salaries, content hash, search words, inferred remote) comes
 * from {@link listingToPostingData}, as for a search's upsert.
 *
 * Every text is made storable ({@link storableText}). The company is the
 * job's own name, else the board's, else the display name of its slug
 * (the rule the search applied when it read the index). The source is the
 * board's site.
 *
 * @returns null when the job has no id
 */
export function boardPostingWrite(
  input: BoardJobInput,
  board: BoardPostingBoard,
  toUsd: UsdConverter,
  now: Date,
): BoardPostingWrite | null {
  const { listing } = input;
  const extras: Record<string, unknown> = {};
  for (const key of Object.keys(listing).sort()) {
    const value = (listing as unknown as Record<string, unknown>)[key];
    if (!OWN_FIELDS.has(key) && value !== undefined) {
      extras[key] = storableValue(value);
    }
  }
  const title = storableText(listing.title);
  const ownCompany = storableText(listing.company);
  const company =
    ownCompany.trim() ||
    board.companyName?.trim() ||
    boardDisplayName(board.slug);
  const url = storableText(listing.url);
  const location = storableText(listing.location);
  const isRemote = listing.isRemote === true;
  const restrictions = (listing.locationRestrictions ?? []).map(storableText);
  const country =
    listing.country == null ? null : storableText(listing.country);
  const postedAt = isoOrNull(listing.postedDate);
  const sourceUpdatedAt = validDateOrNull(input.sourceUpdatedAt);
  const officeNames = input.officeNames.map(storableText);
  const text =
    input.description === null ? null : storableText(input.description);

  const { expiresAt, ...rest } = extras;
  const stored: JobListing = {
    ...(rest as Partial<JobListing>),
    id: storableText(listing.id),
    title,
    company,
    description: text ?? '',
    url,
    location,
    isRemote,
    remoteScope: listing.remoteScope ?? undefined,
    locationRestrictions: isRemote ? restrictions : undefined,
    country: country ?? undefined,
    postedDate: postedAt ? new Date(postedAt) : new Date(Number.NaN),
    source: board.site,
  };
  if (typeof expiresAt === 'string') {
    stored.expiresAt = new Date(expiresAt);
  }
  const posting = listingToPostingData(stored, now, toUsd);
  if (!posting) {
    return null;
  }
  posting.description_complete = posting.description !== '';

  const hashed = [
    title,
    ownCompany || null,
    url,
    location,
    isRemote,
    listing.remoteScope ?? null,
    restrictions,
    country,
    postedAt,
    extras,
    sourceUpdatedAt?.toISOString() ?? null,
    officeNames,
    company,
  ];
  return {
    posting,
    described: text !== null,
    rowHash: createHash('sha1').update(JSON.stringify(hashed)).digest('hex'),
    sourceUpdatedAt,
    officeNames,
  };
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

/** A valid date; null otherwise. */
function validDateOrNull(date: Date | null | undefined): Date | null {
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/** A valid date as an ISO string; null otherwise. */
function isoOrNull(date: Date | null | undefined): string | null {
  return validDateOrNull(date)?.toISOString() ?? null;
}

/** A listing value as stored: dates as ISO strings, every text storable. */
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
