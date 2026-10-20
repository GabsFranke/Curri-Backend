import { classifySeniority } from '../jobs/shared/postings/posting-classifier.util';
import type { Seniority } from '../jobs/types/job-search.types';

/** Longest part of a job title that is classified. */
export const CV_SENIORITY_TITLE_MAX_CHARS = 300;

/**
 * A CV's `seniority`: {@link classifySeniority} of its job title, the rule
 * job postings are classified by, or null when the title is blank. The
 * classifier reads a blank title as `mid`, which would file every CV
 * without a target role as mid-level. Only the first
 * {@link CV_SENIORITY_TITLE_MAX_CHARS} characters are read: a job title is
 * user text with no length limit.
 */
export function cvSeniority(
  jobTitle: string | null | undefined,
): Seniority | null {
  const title = jobTitle?.slice(0, CV_SENIORITY_TITLE_MAX_CHARS).trim();
  return title ? classifySeniority(title) : null;
}
