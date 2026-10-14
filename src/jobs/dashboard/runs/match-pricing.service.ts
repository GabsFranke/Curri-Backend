import { Injectable } from '@nestjs/common';
import type { JobPosting, Prisma } from '@prisma/client';
import {
  type CacheReadOptions,
  JobCacheService,
  KEYWORD_FALLBACK_MODEL,
} from '../../shared/cache/job-cache.service';
import {
  ProfileReadingService,
  type ReadingEstimate,
} from '../../shared/profile-reading/profile-reading.service';
import type { JobListing } from '../../types/job.types';
import {
  contentHashForUser,
  listingForUser,
} from '../core/custom-description.util';
import type { PricedJob } from '../jobs-billing.service';

/** A posting of the user's feed to price, with the description they pasted. */
export interface PricingState {
  posting_id: string;
  posting: JobPosting;
  custom_description: string | null;
}

/** Options of {@link MatchPricingService.price}. */
export interface PricingOptions extends CacheReadOptions {
  /** Postings refreshed for free (outdated by the scorer). */
  freePostingIds?: ReadonlySet<string>;
}

/** A posting as a match run will score and the estimate prices it. */
export interface PricedPosting extends PricedJob {
  postingId: string;
  listing: JobListing;
}

/**
 * Prices postings for the match run estimate: each as it will be scored
 * (with the description the user pasted, when there is one), and whether
 * its requirements are cached under that content hash (fresh and not a
 * keyword fallback, which the extractor treats as a miss). One cache query
 * for the whole list. Also says whether a run would read the profile, which
 * the estimate prices once per run. Makes no LLM call.
 */
@Injectable()
export class MatchPricingService {
  constructor(
    private readonly jobCache: JobCacheService,
    private readonly readings: ProfileReadingService,
  ) {}

  /**
   * The profile reading call a match run of the user started now would
   * make, sized from the profile, or null
   * (`ProfileReadingService.readingEstimate`): the estimate's `reading`
   * option. Starts nothing.
   */
  readingEstimate(userId: string): Promise<ReadingEstimate | null> {
    return this.readings.readingEstimate(userId);
  }

  /**
   * `states` priced, in the same order. `client`: the transaction to read
   * the cache through (a caller holding the billed-operation lock), else
   * the pool. A refresh reads cached requirements of any age
   * (`options.anyAge`) and prices `options.freePostingIds` free.
   */
  async price(
    states: readonly PricingState[],
    client?: Prisma.TransactionClient,
    options: PricingOptions = {},
  ): Promise<PricedPosting[]> {
    if (states.length === 0) {
      return [];
    }
    const hashes = states.map((state) =>
      contentHashForUser(state.posting, state.custom_description),
    );
    const cache = await this.jobCache.getByHashes(hashes, client, {
      anyAge: options.anyAge ?? false,
    });
    return states.map((state, index) => {
      const entry = cache.get(hashes[index]);
      return {
        postingId: state.posting_id,
        listing: listingForUser(state.posting, state.custom_description),
        cached:
          !!entry && entry.requirements.modelUsed !== KEYWORD_FALLBACK_MODEL,
        ...(options.freePostingIds?.has(state.posting_id)
          ? { free: true }
          : {}),
      };
    });
  }
}
