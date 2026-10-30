import { createHash } from 'crypto';
import type { JobListing } from '../../types/job.types';
import { MANUAL_POSTING_SOURCE } from './posting.constants';

/** Trim and collapse every whitespace run to one space. */
export function collapseWhitespace(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * The requirements-cache key for a job: SHA-256 of the JSON array of its
 * title, company and description, each lowercased with whitespace
 * collapsed. The prompt reads all three, so all three key the cache: two
 * postings that share a boilerplate description no longer share
 * requirements. Stored postings keep it as their content hash.
 *
 * A job the user pasted ({@link MANUAL_POSTING_SOURCE}) also keys it by
 * its `id`, the posting's external id, a hash of the user id and the text:
 * one user's cache entry never answers for (or confirms) another user's
 * paste of the same text.
 *
 * Kept apart from the requirement extractor, whose imports pull in the
 * LLM client, so the posting mapper and the board index job can use it.
 */
export function jobContentHash(
  job: Pick<JobListing, 'title' | 'company' | 'description'> &
    Partial<Pick<JobListing, 'source' | 'id'>>,
): string {
  const fields = [job.title, job.company, job.description].map((field) =>
    collapseWhitespace(field).toLowerCase(),
  );
  if (job.source === MANUAL_POSTING_SOURCE && job.id) {
    fields.push(job.id);
  }
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}
