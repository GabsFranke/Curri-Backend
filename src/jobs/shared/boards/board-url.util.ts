import { LEVER_EU_PREFIX } from '../providers/ats/lever.provider';
import {
  BOARD_HOSTS,
  BOARD_SITES,
  type BoardSite,
  LEVER_EU_HOST,
} from './board-sites';

/** A company board named by a job link or a crawled URL. */
export interface BoardRef {
  site: BoardSite;
  /**
   * The board's slug as found (case kept), used in the API path; a Lever
   * EU board is `eu:<slug>`.
   */
  slug: string;
}

/**
 * First path parts of the board hosts that name one of their own pages,
 * never a board. Matched exactly, in any case: `b` is reserved, `bosch`
 * is a board.
 */
export const RESERVED_BOARD_PATHS: ReadonlySet<string> = new Set([
  'embed',
  'api',
  'v1',
  'static',
  'assets',
  'favicon.ico',
  'robots.txt',
  'sitemap.xml',
  '_next',
  'b',
  'meeting',
]);

/** A board slug in lowercase. */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

/** An Ashby board slug in lowercase: single spaces between its words. */
const SPACED_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9._-]| (?=[a-z0-9._-]))*$/;

/** Last slug parts {@link boardDisplayName} drops: a domain ending. */
const DOMAIN_ENDINGS: ReadonlySet<string> = new Set(['com', 'io', 'ai', 'co']);

/** A Lever slug without its `eu:` prefix; any other slug as it is. */
function bareSlug(site: BoardSite, slug: string): string {
  return site === 'lever' && slug.startsWith(LEVER_EU_PREFIX)
    ? slug.slice(LEVER_EU_PREFIX.length)
    : slug;
}

/**
 * Whether `slug` can name a board of `site`: once a Lever `eu:` prefix is
 * stripped, its lowercase form is a letter or digit followed by letters,
 * digits, `.`, `_` or `-` (Ashby also allows single spaces between words,
 * as in `flock safety`), and is not one of {@link RESERVED_BOARD_PATHS}.
 */
export function isBoardSlug(site: BoardSite, slug: string): boolean {
  const lower = bareSlug(site, slug).toLowerCase();
  if (RESERVED_BOARD_PATHS.has(lower)) {
    return false;
  }
  return (site === 'ashby' ? SPACED_SLUG_PATTERN : SLUG_PATTERN).test(lower);
}

/** The unique key of a board's slug (`company_boards.slug_key`): its lowercase form. */
export function boardSlugKey(slug: string): string {
  return slug.toLowerCase();
}

/**
 * The board an http(s) URL on one of the {@link BOARD_HOSTS} points at:
 * its first path part, percent-decoded, case kept (`eu:` added on Lever's
 * EU host). Null for any other host, or when that part is no board slug
 * ({@link isBoardSlug}) or cannot be decoded.
 */
export function boardRefFromUrl(url: string): BoardRef | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  const host = parsed.hostname;
  const site = BOARD_SITES.find((candidate) =>
    BOARD_HOSTS[candidate].includes(host),
  );
  if (!site) {
    return null;
  }
  let slug: string;
  try {
    slug = decodeURIComponent(parsed.pathname.split('/')[1] ?? '');
  } catch {
    return null;
  }
  if (!isBoardSlug(site, slug)) {
    return null;
  }
  return {
    site,
    slug: host === LEVER_EU_HOST ? `${LEVER_EU_PREFIX}${slug}` : slug,
  };
}

/**
 * A company name made from a board slug, for a board no better source
 * named yet: the slug (without a Lever `eu:` prefix) split on `-`, `_`,
 * `.` and spaces, each part capitalized, a last part `com`, `io`, `ai` or
 * `co` dropped (`kraken.com` is "Kraken", `grafana-labs` is "Grafana
 * Labs").
 */
export function boardDisplayName(slug: string): string {
  const bare = slug.startsWith(LEVER_EU_PREFIX)
    ? slug.slice(LEVER_EU_PREFIX.length)
    : slug;
  const parts = bare.split(/[-_.\s]+/).filter((part) => part);
  if (
    parts.length > 1 &&
    DOMAIN_ENDINGS.has(parts[parts.length - 1].toLowerCase())
  ) {
    parts.pop();
  }
  const name = parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return name || bare;
}
