import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { JobListing } from '../../types/job.types';

/**
 * Deduplicates {@link JobListing} arrays from multiple provider sources.
 *
 * Matching strategy (conservative — false positives worse than false negatives):
 * 1. **URL-based matching** — primary signal. Same normalized URL → same job.
 * 2. **URL + title composite** — secondary confirmation.
 *
 * When a duplicate is detected, the first occurrence's data is preserved and
 * the additional source tags are appended via {@link JobListing.sourceTags}.
 *
 * @example
 * ```typescript
 * const dedup = new DeduplicationService();
 * const listings = [
 *   { title: 'Senior Dev', url: 'https://example.com/jobs/123', source: 'jsearch', ... },
 *   { title: 'Senior Developer', url: 'https://example.com/jobs/123', source: 'indeed', ... },
 * ];
 * const result = dedup.deduplicate(listings);
 * // result.length === 1
 * // result[0].source === 'jsearch'
 * // result[0].sourceTags === ['jsearch', 'indeed']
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

    // Track seen listings by URL and by URL+title composite key
    const seenByUrl = new Map<string, number>();
    const seenByComposite = new Map<string, number>();
    const result: JobListing[] = [];

    for (let i = 0; i < listings.length; i++) {
      const listing = listings[i];
      const urlKey = this.normalizeUrl(listing.url);
      const titleKey = this.normalizeTitle(listing.title);
      const compositeKey = `${urlKey}||${titleKey}`;

      // Check for URL-based duplicate (strongest signal)
      if (urlKey && seenByUrl.has(urlKey)) {
        const existingIndex = seenByUrl.get(urlKey)!;
        this.mergeSourceTag(result[existingIndex], listing.source);
        this.logger.debug(
          `Deduplicated by URL: "${listing.title}" → merged into existing listing`,
        );
        continue;
      }

      // Check for composite duplicate (URL + title match)
      if (urlKey && titleKey && seenByComposite.has(compositeKey)) {
        const existingIndex = seenByComposite.get(compositeKey)!;
        this.mergeSourceTag(result[existingIndex], listing.source);
        this.logger.debug(
          `Deduplicated by URL+title: "${listing.title}" → merged into existing listing`,
        );
        continue;
      }

      // New unique listing — add to result
      const resultIndex = result.length;
      result.push({ ...listing });

      if (urlKey) {
        seenByUrl.set(urlKey, resultIndex);
      }
      if (urlKey && titleKey) {
        seenByComposite.set(compositeKey, resultIndex);
      }
    }

    this.logger.debug(
      `Deduplication: ${listings.length} input → ${result.length} unique listings`,
    );

    return result;
  }

  /**
   * Appends a source tag to an existing listing, initializing sourceTags
   * if this is the first merge.
   */
  private mergeSourceTag(existing: JobListing, newSource: string): void {
    if (!existing.sourceTags) {
      existing.sourceTags = [existing.source];
    }
    if (!existing.sourceTags.includes(newSource)) {
      existing.sourceTags.push(newSource);
    }
  }

  /**
   * Normalizes a URL for comparison by:
   * - Converting to lowercase
   * - Stripping protocol (http://, https://)
   * - Stripping "www." prefix
   * - Stripping trailing slash
   * - Stripping query parameters and fragment
   * - Collapsing whitespace
   *
   * Returns empty string for empty/whitespace-only URLs.
   */
  private normalizeUrl(url: string): string {
    if (!url || !url.trim()) {
      return '';
    }

    let normalized = url.trim().toLowerCase();

    // Strip protocol
    normalized = normalized.replace(/^https?:\/\//, '');

    // Strip www. prefix
    normalized = normalized.replace(/^www\./, '');

    // Strip fragment
    const fragmentIndex = normalized.indexOf('#');
    if (fragmentIndex !== -1) {
      normalized = normalized.substring(0, fragmentIndex);
    }

    // Strip query string
    const queryIndex = normalized.indexOf('?');
    if (queryIndex !== -1) {
      normalized = normalized.substring(0, queryIndex);
    }

    // Strip trailing slash
    normalized = normalized.replace(/\/+$/, '');

    // Collapse whitespace
    normalized = normalized.replace(/\s+/g, '');

    return normalized;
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
