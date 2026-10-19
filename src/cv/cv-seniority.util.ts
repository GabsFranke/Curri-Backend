import { classifySeniority } from '../jobs/shared/postings/posting-classifier.util';
import type { Seniority } from '../jobs/types/job-search.types';

/**
 * A CV's `seniority`: {@link classifySeniority} of its job title, the rule
 * job postings are classified by, or null when the title is blank. The
 * classifier reads a blank title as `mid`, which would file every CV
 * without a target role as mid-level.
 */
export function cvSeniority(
  jobTitle: string | null | undefined,
): Seniority | null {
  return jobTitle?.trim() ? classifySeniority(jobTitle) : null;
}
