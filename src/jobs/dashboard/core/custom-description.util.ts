import type { JobPosting } from '@prisma/client';
import type { JobListing } from '../../types/job.types';
import { jobContentHash } from '../../shared/extraction/requirement-extractor.service';
import { sanitizeUntrustedText } from '../../shared/llm/untrusted-text.util';
import { postingToListing } from '../../shared/postings/posting.mapper';

/** Shortest description a user may paste for a posting. */
export const CUSTOM_DESCRIPTION_MIN_CHARS = 200;

/** Longest description a user may paste (the stored description cap). */
export const CUSTOM_DESCRIPTION_MAX_CHARS = 12000;

/**
 * A pasted description as stored: line breaks normalized, control
 * characters removed, runs of blank lines collapsed, trimmed. Not capped,
 * so an over-long text fails validation instead of being cut.
 */
export function cleanCustomDescription(text: unknown): string {
  return sanitizeUntrustedText(text, Number.MAX_SAFE_INTEGER);
}

/**
 * A posting as scored for one user: with their pasted description
 * (`customDescription`) in place of the provider's, which is then complete;
 * else as stored.
 */
export function listingForUser(
  posting: JobPosting,
  customDescription: string | null | undefined,
): JobListing {
  const listing = postingToListing(posting);
  if (customDescription) {
    listing.description = customDescription;
    delete listing.descriptionComplete;
  }
  return listing;
}

/**
 * The content hash a score of the posting is recorded under for one user:
 * {@link jobContentHash} of the title, company and their pasted
 * description when they pasted one, else the posting's `content_hash`.
 * Changing or removing the pasted text changes it, which makes a score
 * outdated.
 */
export function contentHashForUser(
  posting: Pick<JobPosting, 'title' | 'company' | 'content_hash'>,
  customDescription: string | null | undefined,
): string {
  return customDescription
    ? jobContentHash({
        title: posting.title,
        company: posting.company,
        description: customDescription,
      })
    : posting.content_hash;
}
