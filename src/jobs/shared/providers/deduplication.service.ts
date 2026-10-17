import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { JobListing, RemoteScope } from '../../types/job.types';
import { comparableText, UNKNOWN_COMPANY } from '../postings/company-key.util';

/**
 * Query parameters that only track where a click came from. They are dropped
 * from the URL key; every other parameter is kept because it can identify the
 * posting (Indeed's `viewjob?jk=111` and `viewjob?jk=222` are different jobs).
 */
const TRACKING_PARAMS = new Set([
  'gclid',
  'fbclid',
  'ref',
  'refid',
  'src',
  'source',
  'trk',
]);

/**
 * Deduplicates {@link JobListing} arrays from multiple provider sources.
 *
 * Matching strategy (conservative: false positives are worse than false
 * negatives):
 * 1. **Same listing**: the same `source:id` seen twice (for example returned
 *    by two queries) is one listing, whatever its URL.
 * 2. **Same posting**: listings whose normalized URL AND normalized title both
 *    match are one job. A URL match alone is not enough.
 * 3. **Same remote posting on two job boards**: remote listings
 *    (`isRemote`) from different sources whose company and title match
 *    (case, accents and punctuation ignored) are one job when their reaches
 *    agree ({@link reachMatch}). Job boards (Himalayas, Jobicy) link to their
 *    own job pages, so their URLs never match, and a remote posting has no
 *    location that could tell two openings of the same title apart. Two
 *    listings of one source are never merged this way: the board lists them
 *    as two postings. A merge never loses who may apply: listings whose
 *    reaches differ (a US-only one and a LATAM one) stay apart, and of
 *    several candidates the one whose reach best covers the new listing's
 *    is chosen.
 *
 * When a duplicate is detected, the first occurrence's data is preserved and
 * the additional source tags are appended via {@link JobListing.sourceTags}.
 * A kept remote listing of unknown reach takes only the reach of a
 * duplicate that states one (rule 3: its `remoteScope`,
 * `locationRestrictions` and `timezoneRestrictions`); its own text, URL,
 * id and source stay.
 *
 * @example
 * ```typescript
 * const dedup = new DeduplicationService();
 * const listings = [
 *   { title: 'Senior Dev', url: 'https://example.com/jobs/123', source: 'himalayas', ... },
 *   { title: 'Senior Dev', url: 'https://example.com/jobs/123?utm_source=x', source: 'jobicy', ... },
 * ];
 * const result = dedup.deduplicate(listings);
 * // result.length === 1
 * // result[0].source === 'himalayas'
 * // result[0].sourceTags === ['himalayas', 'jobicy']
 * ```
 */
@Injectable()
export class DeduplicationService {
  private readonly logger = new LoggerService(DeduplicationService.name);

  /**
   * Deduplicates an array of job listings from multiple providers.
   *
   * @param listings - Array of job listings potentially containing duplicates
   * @returns Deduplicated array with merged source tags
   */
  deduplicate(listings: JobListing[]): JobListing[] {
    if (!listings || listings.length === 0) {
      return [];
    }

    // Track seen listings by `source:id`, by URL+title composite key and by
    // company+title of remote postings
    const seenById = new Map<string, number>();
    const seenByComposite = new Map<string, number>();
    const seenByRemotePosting = new Map<string, number[]>();
    const result: JobListing[] = [];

    for (const listing of listings) {
      const idKey = this.listingIdKey(listing);
      const urlKey = this.normalizeUrl(listing.url);
      const titleKey = this.normalizeTitle(listing.title);
      const compositeKey = urlKey && titleKey ? `${urlKey}||${titleKey}` : '';
      const remoteKey = this.remotePostingKey(listing);

      // The same provider listing seen again (e.g. returned by two queries)
      const sameListing = idKey ? seenById.get(idKey) : undefined;
      if (sameListing !== undefined) {
        this.mergeSource(result[sameListing], listing);
        continue;
      }

      // The same posting under another id: URL and title both match
      const samePosting = compositeKey
        ? seenByComposite.get(compositeKey)
        : undefined;
      if (samePosting !== undefined) {
        this.mergeSource(result[samePosting], listing);
        if (idKey) {
          seenById.set(idKey, samePosting);
        }
        this.logger.debug(
          `Deduplicated by URL+title: "${listing.title}" → merged into existing listing`,
        );
        continue;
      }

      // The same remote posting on another job board: company and title
      // match, and the reaches agree
      const sameRemotePosting = remoteKey
        ? this.bestRemoteMatch(
            result,
            seenByRemotePosting.get(remoteKey) ?? [],
            listing,
          )
        : undefined;
      if (sameRemotePosting !== undefined) {
        this.mergeRemote(result[sameRemotePosting], listing);
        if (idKey) {
          seenById.set(idKey, sameRemotePosting);
        }
        this.logger.debug(
          `Deduplicated by company+title: "${listing.title}" at "${listing.company}" → merged into existing listing`,
        );
        continue;
      }

      // New unique listing: add to result
      const resultIndex = result.length;
      result.push({
        ...listing,
        sourceIds: {
          ...listing.sourceIds,
          ...this.sourceIdEntry(listing),
        },
      });

      if (idKey) {
        seenById.set(idKey, resultIndex);
      }
      if (compositeKey) {
        seenByComposite.set(compositeKey, resultIndex);
      }
      if (remoteKey) {
        seenByRemotePosting.set(remoteKey, [
          ...(seenByRemotePosting.get(remoteKey) ?? []),
          resultIndex,
        ]);
      }
    }

    this.logger.debug(
      `Deduplication: ${listings.length} input → ${result.length} unique listings`,
    );

    return result;
  }

  /**
   * Folds a duplicate into the listing that is being kept.
   *
   * Records both the duplicate's source tag and its own external job id. The
   * id matters because the duplicate itself is discarded: without it the merged
   * listing could no longer be recognised under that provider's identity, which
   * is how hidden jobs are keyed. An id already recorded for the same source
   * is never overwritten, so the kept listing's own `(source, id)` survives a
   * same-source merge.
   */
  private mergeSource(existing: JobListing, duplicate: JobListing): void {
    if (!existing.sourceTags) {
      existing.sourceTags = [existing.source];
    }
    if (!existing.sourceTags.includes(duplicate.source)) {
      existing.sourceTags.push(duplicate.source);
    }

    const sourceIds = { ...existing.sourceIds };
    for (const [source, id] of Object.entries(this.sourceIdEntry(duplicate))) {
      sourceIds[source] ??= id;
    }
    existing.sourceIds = sourceIds;
  }

  /**
   * Of the kept listings with the same company and title (`candidates`,
   * indices into `result`), the one `listing` is merged into: not already
   * holding a listing of its source, with the best {@link reachMatch}; none
   * when no reach agrees.
   */
  private bestRemoteMatch(
    result: JobListing[],
    candidates: number[],
    listing: JobListing,
  ): number | undefined {
    let best: number | undefined;
    let bestScore = -1;
    for (const index of candidates) {
      if (this.hasSource(result[index], listing.source)) {
        continue;
      }
      const score = reachMatch(result[index], listing);
      if (score > bestScore) {
        best = index;
        bestScore = score;
      }
    }
    return best;
  }

  /**
   * Folds a remote duplicate into the kept listing, which stays: the first
   * copy in provider order keeps its text, URL, id and source. A kept
   * listing of unknown reach ({@link reachOf}) takes the reach of a
   * duplicate that states one: its `remoteScope` and
   * `locationRestrictions` (what {@link reachOf} reads) and its
   * `timezoneRestrictions`, so the merge does not hide who may apply, and
   * a later copy is matched against that reach ({@link reachMatch}). Then
   * the duplicate's source tag and id are merged as for any duplicate
   * ({@link mergeSource}).
   */
  private mergeRemote(kept: JobListing, duplicate: JobListing): void {
    if (reachOf(kept) === 'unknown' && reachOf(duplicate) !== 'unknown') {
      kept.remoteScope = duplicate.remoteScope;
      kept.locationRestrictions = duplicate.locationRestrictions && [
        ...duplicate.locationRestrictions,
      ];
      kept.timezoneRestrictions = duplicate.timezoneRestrictions && [
        ...duplicate.timezoneRestrictions,
      ];
    }
    this.mergeSource(kept, duplicate);
  }

  /** Whether a kept listing already includes a listing of `source`. */
  private hasSource(existing: JobListing, source: string): boolean {
    const wanted =
      typeof source === 'string' ? source.trim().toLowerCase() : '';
    return (existing.sourceTags ?? [existing.source]).some(
      (tag) => typeof tag === 'string' && tag.trim().toLowerCase() === wanted,
    );
  }

  /**
   * `company||title` of a remote listing, both lowercased with accents
   * removed and every run of other characters than letters, digits, `+`
   * and `#` as one space ("C++" and "C#" stay apart from "C"); `''` for an
   * on-site listing, a missing company or title, or the "Unknown Company"
   * placeholder.
   */
  private remotePostingKey(listing: JobListing): string {
    if (listing.isRemote !== true) {
      return '';
    }
    const company = comparableText(listing.company);
    const title = comparableText(listing.title);
    return company && title && company !== UNKNOWN_COMPANY
      ? `${company}||${title}`
      : '';
  }

  /** `source:id` of one provider listing, or `''` when either half is missing. */
  private listingIdKey(listing: JobListing): string {
    const [entry] = Object.entries(this.sourceIdEntry(listing));
    return entry ? `${entry[0]}:${entry[1]}` : '';
  }

  /**
   * The `{ [lowercased source]: external id }` entry for one listing, or an
   * empty object when either half is missing.
   */
  private sourceIdEntry(listing: JobListing): Record<string, string> {
    if (typeof listing.source !== 'string' || !listing.source.trim()) {
      return {};
    }
    if (typeof listing.id !== 'string' || !listing.id) {
      return {};
    }
    return { [listing.source.trim().toLowerCase()]: listing.id };
  }

  /**
   * Normalizes a URL for comparison by:
   * - Converting to lowercase
   * - Stripping protocol (http://, https://)
   * - Stripping "www." prefix
   * - Stripping the fragment and trailing slashes
   * - Dropping tracking query parameters (`utm_*` and {@link TRACKING_PARAMS})
   *   and sorting the rest, so parameter order does not matter
   * - Removing whitespace
   *
   * Returns empty string for empty/whitespace-only URLs.
   */
  private normalizeUrl(url: string): string {
    if (!url || !url.trim()) {
      return '';
    }

    let normalized = url.toLowerCase().replace(/\s+/g, '');

    // Strip protocol
    normalized = normalized.replace(/^https?:\/\//, '');

    // Strip www. prefix
    normalized = normalized.replace(/^www\./, '');

    // Strip fragment
    const fragmentIndex = normalized.indexOf('#');
    if (fragmentIndex !== -1) {
      normalized = normalized.substring(0, fragmentIndex);
    }

    // Split off the query string
    let query = '';
    const queryIndex = normalized.indexOf('?');
    if (queryIndex !== -1) {
      query = normalized.substring(queryIndex + 1);
      normalized = normalized.substring(0, queryIndex);
    }

    // Strip trailing slash
    normalized = normalized.replace(/\/+$/, '');

    const params = query
      .split('&')
      .filter((param) => param && !isTrackingParam(param))
      .sort();

    return params.length > 0 ? `${normalized}?${params.join('&')}` : normalized;
  }

  /**
   * Normalizes a job title for comparison by:
   * - Converting to lowercase
   * - Collapsing multiple whitespace characters to a single space
   * - Trimming leading/trailing whitespace
   *
   * Returns empty string for empty/whitespace-only titles.
   */
  private normalizeTitle(title: string): string {
    if (!title || !title.trim()) {
      return '';
    }

    return title.trim().toLowerCase().replace(/\s+/g, ' ');
  }
}

/**
 * A remote listing's reach: its scope, with a restriction list that names
 * no country read as unknown.
 */
function reachOf(listing: JobListing): RemoteScope {
  const scope = listing.remoteScope ?? 'unknown';
  return scope === 'restricted' &&
    (listing.locationRestrictions ?? []).length === 0
    ? 'unknown'
    : scope;
}

/**
 * How well a kept listing's reach covers a duplicate's, or -1 when merging
 * them would lose who may apply:
 * - unknown on either side: 0 (it says nothing to lose);
 * - both worldwide: the best score;
 * - both restricted: the size of the duplicate's list when every country
 *   of it is in the kept list (then the kept list is already the union),
 *   else -1;
 * - worldwide and restricted: -1.
 */
function reachMatch(kept: JobListing, duplicate: JobListing): number {
  const keptReach = reachOf(kept);
  const duplicateReach = reachOf(duplicate);
  if (keptReach === 'unknown' || duplicateReach === 'unknown') {
    return 0;
  }
  if (keptReach === 'worldwide' && duplicateReach === 'worldwide') {
    return Number.MAX_SAFE_INTEGER;
  }
  if (keptReach === 'restricted' && duplicateReach === 'restricted') {
    const keptCodes = new Set(kept.locationRestrictions);
    const codes = duplicate.locationRestrictions ?? [];
    return codes.every((code) => keptCodes.has(code)) ? codes.length : -1;
  }
  return -1;
}

/** Whether a lowercased `name=value` query pair is a tracking parameter. */
function isTrackingParam(param: string): boolean {
  const name = param.split('=')[0];
  return name.startsWith('utm_') || TRACKING_PARAMS.has(name);
}
