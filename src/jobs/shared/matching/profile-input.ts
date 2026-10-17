import { createHash } from 'crypto';
import { SectionType } from '@prisma/client';
import { wrapUntrusted } from '../llm/untrusted-text.util';

/**
 * Keys removed from every profile item, at any depth, before a model reads
 * it: contact details, links and URLs (they can name the person), and a
 * credential's id.
 */
const PII_KEYS = new Set([
  'email',
  'phone',
  'links',
  'location',
  'user_facing_msg',
  'project_url',
  'url',
  'credential_url',
  'credential_id',
]);

/**
 * Keys also removed, at any depth, from ABOUT_ME items: the person's name.
 * Elsewhere `name` names a certification, an award or a project and stays.
 */
const ABOUT_ME_PII_KEYS = new Set([...PII_KEYS, 'name', 'lastName']);

/** `value` without any of `keys`, at any depth. */
function withoutKeys(value: unknown, keys: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) {
    return value.map((child) => withoutKeys(child, keys));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !keys.has(key))
        .map(([key, child]) => [key, withoutKeys(child, keys)]),
    );
  }
  return value;
}

/**
 * The data of one item of `sectionType` without its PII: email, phone,
 * links, location, user_facing_msg, project_url, url, credential_url and
 * credential_id at any depth in every item, and `name` and `lastName` at
 * any depth in an ABOUT_ME item.
 */
export function stripPii(value: unknown, sectionType: string): unknown {
  return withoutKeys(
    value,
    sectionType === SectionType.ABOUT_ME ? ABOUT_ME_PII_KEYS : PII_KEYS,
  );
}

/** One ACTIVE profile item as a model sees it. */
export interface ProfileInputItem {
  section_type: string;
  data: unknown;
}

/**
 * The whole profile for a model: one `## <SECTION_TYPE>` block per item
 * with its data as JSON (PII removed, {@link stripPii}), blocks separated by
 * a blank line, fenced in `<profile>` tags.
 */
export function buildProfileInput(items: ProfileInputItem[]): string {
  const blocks = items
    .map(
      (item) =>
        `## ${item.section_type}\n${JSON.stringify(stripPii(item.data, item.section_type))}`,
    )
    .join('\n\n');
  return wrapUntrusted('profile', blocks);
}

/**
 * The profile fingerprint: `sha256` of the sorted ids of the user's ACTIVE
 * profile versions of every section, first 32 hex chars. ACTIVE versions
 * are never edited in place, so it changes exactly when the profile does.
 * Stored with each score (`match_profile_fingerprint`).
 */
export function profileFingerprint(versionIds: string[]): string {
  return createHash('sha256')
    .update([...versionIds].sort().join('\n'))
    .digest('hex')
    .slice(0, 32);
}

/** Sections a search can be built from, when they hold any text. */
const SEARCH_SIGNAL_SECTIONS = new Set<string>([
  SectionType.EXPERIENCE,
  SectionType.SKILLS,
  SectionType.ABOUT_ME,
]);

/** Whether `value` holds a non-empty string at any depth. */
function hasText(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some(hasText);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some(hasText);
  }
  return false;
}

/**
 * Whether the profile has something to build searches from: an EXPERIENCE,
 * SKILLS or ABOUT_ME item with text once its personal details are removed
 * ({@link stripPii}).
 */
export function hasSearchSignal(items: ProfileInputItem[]): boolean {
  return items.some(
    (item) =>
      SEARCH_SIGNAL_SECTIONS.has(item.section_type) &&
      hasText(stripPii(item.data, item.section_type)),
  );
}
