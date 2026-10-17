import { createHash } from 'crypto';
import type { JobListing } from '../../types/job.types';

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
 * Kept apart from the requirement extractor, whose imports pull in the
 * LLM client, so the posting mapper and the board index job can use it.
 */
export function jobContentHash(
  job: Pick<JobListing, 'title' | 'company' | 'description'>,
): string {
  const fields = [job.title, job.company, job.description].map((field) =>
    collapseWhitespace(field).toLowerCase(),
  );
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}
