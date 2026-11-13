import type { JobPosting, Prisma } from '@prisma/client';
import type { JobListing } from '../../types/job.types';
import {
  hasExtractableDescription,
  jobContentHash,
} from '../../shared/extraction/requirement-extractor.service';
import { sanitizeUntrustedText } from '../../shared/llm/untrusted-text.util';
import { postingToListing } from '../../shared/postings/posting.mapper';

/** Shortest description a user may paste for a posting. */
export const CUSTOM_DESCRIPTION_MIN_CHARS = 200;

/** How much of a description {@link isScorable} reads (80 characters are needed). */
const EXTRACTABLE_SCAN_CHARS = 2000;

/** Longest description a user may paste (the stored description cap). */
export const CUSTOM_DESCRIPTION_MAX_CHARS = 12000;

/**
 * Bidi embedding, override and isolate controls: they can make the text
 * shown read differently from the text stored.
 */
const BIDI_CONTROLS = /[‪-‮⁦-⁩]/g;

/**
 * Pasted text as stored (a description, and a pasted job's title and
 * company): line breaks normalized, control and bidi control characters
 * removed, runs of blank lines collapsed, trimmed. Not capped, so an
 * over-long text fails validation instead of being cut.
 */
export function cleanCustomDescription(text: unknown): string {
  return sanitizeUntrustedText(
    typeof text === 'string' ? text.replace(BIDI_CONTROLS, '') : text,
    Number.MAX_SAFE_INTEGER,
  );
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
 * outdated. A pasted posting's key holds its external id (see
 * {@link jobContentHash}), so its `source` and `external_id` are read
 * when given.
 */
export function contentHashForUser(
  posting: Pick<JobPosting, 'title' | 'company' | 'content_hash'> &
    Partial<Pick<JobPosting, 'source' | 'external_id'>>,
  customDescription: string | null | undefined,
): string {
  return customDescription
    ? jobContentHash({
        title: posting.title,
        company: posting.company,
        description: customDescription,
        source: posting.source,
        id: posting.external_id,
      })
    : posting.content_hash;
}

/**
 * Whether a user's posting can be scored: its description for them (the
 * pasted one, else the posting's) is long enough to extract requirements
 * from ({@link hasExtractableDescription}), and it is not only the source's
 * short excerpt (`description_complete` false, as Careerjet gives) left
 * without a pasted full description. An excerpt yields a requirement or two
 * and no years, and what it does not state scores full marks, so its score
 * would read high for no reason. The one rule of every scoring path: the
 * selections, auto-score, the card's Score, the run worker and the feed's
 * `scorable`.
 */
export function isScorable(state: {
  custom_description: string | null;
  posting: Pick<JobPosting, 'description' | 'description_complete'>;
}): boolean {
  if (
    state.custom_description === null &&
    !state.posting.description_complete
  ) {
    return false;
  }
  // The extractor's minimum is far below this, so the start is enough.
  return hasExtractableDescription({
    description: (state.custom_description ?? state.posting.description).slice(
      0,
      EXTRACTABLE_SCAN_CHARS,
    ),
  });
}

/**
 * The user job states whose posting is only an excerpt with no pasted
 * description: never scorable ({@link isScorable}), so the queries that
 * pick postings to score leave them out up front.
 */
export const EXCERPT_ONLY_WHERE = {
  custom_description: null,
  posting: { description_complete: false },
} satisfies Prisma.UserJobStateWhereInput;
