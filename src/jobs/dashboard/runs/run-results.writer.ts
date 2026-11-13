import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { toStoredScore } from '../../dto/job.mappers';
import type { JobMatchScore } from '../../shared/matching/matching.types';
import { MATCH_SCORER_VERSION } from '../../shared/matching/match-judge.reply';
import { toMatchTier } from '../../types/job-search.types';
import { EXCERPT_ONLY_WHERE } from '../core/custom-description.util';
import { FEED_MAX_POSTINGS } from '../core/jobs-dashboard.constants';

/**
 * What a stored score was computed from (D13 `scoreOutdated`), besides the
 * profile fingerprint the score carries (`JobMatchScore.profileFingerprint`).
 */
export interface ScoreContext {
  /** `job_postings.content_hash` of the scored posting. */
  contentHash: string;
  scoredAt: Date;
}

/**
 * Writes run results into `user_job_states`. Runs own the found and match
 * columns; the feed owns the user timestamps (`seen_at`, `saved_at`,
 * `hidden_at`, `applied_at`) and the tailor columns, which are never
 * written here.
 *
 * Every method takes the transaction client of the caller's lease-guarded
 * transaction (see `leaseHeld`), so a worker that lost its run writes
 * nothing.
 */
/**
 * How much a feed row holds for the user, to keep the copy of a merged job
 * that matters most: applied 8, saved 4, a tailored CV 2, a score 1, a
 * plain row 0 (summed).
 */
function stateValue(state: {
  applied_at: Date | null;
  saved_at: Date | null;
  tailored_cv_id: string | null;
  match_scored_at: Date | null;
}): number {
  return (
    (state.applied_at ? 8 : 0) +
    (state.saved_at ? 4 : 0) +
    (state.tailored_cv_id ? 2 : 0) +
    (state.match_scored_at ? 1 : 0)
  );
}

@Injectable()
export class RunResultsWriter {
  /**
   * Records a search run's postings in the user's feed.
   *
   * New rows get `first_found_at = last_found_at = foundAt` (one timestamp
   * for the whole run, equal to the run's `started_at`, so they count as new
   * for `isNew`). Existing rows keep `first_found_at` and every user
   * timestamp and get `last_found_at = foundAt`. Every row gets
   * `last_run_id` and `relevance_rank` (its 0-based position among the
   * recorded postings). Existing rows are updated in one statement.
   *
   * A job merged from several providers' postings ({@link chooseCopies}) is
   * recorded under the copy the user already has, and left out when the
   * user hid any of its copies, so which copy deduplication keeps (it can
   * change between runs) never brings a job back as new.
   *
   * A posting deleted since the search read it (a closed board posting
   * the board index pruned) is skipped: the postings new to the user are
   * first locked `FOR KEY SHARE` in id order, which keeps them from being
   * deleted until the transaction ends, and the ids not found are dropped,
   * so the rows insert without a foreign key error.
   *
   * A run may record several times as its sources answer, each call with
   * everything found so far. A job the run recorded under one copy keeps
   * that copy in the calls after it, even when a better copy arrives later
   * (the rule of {@link chooseCopies} for a row of any earlier call or
   * search), so the copy a user opens or scores mid-run stays. In every call
   * the user's rows of this run that are not among the postings recorded in
   * it are taken out of the run (`last_run_id = NULL`), so a job never shows
   * twice (a later copy can merge two jobs that earlier calls recorded
   * separately). `last_run_id` is only read as "in the newest run", so NULL
   * is safe. Rows already holding this run and rank are not written again.
   *
   * @param postingIds - the run's deduplicated postings in provider order
   * @param copies - other postings merged into a kept one, by its id
   * @returns how many postings entered the feed with this run
   */
  async recordSearchResults(
    tx: Prisma.TransactionClient,
    userId: string,
    runId: string,
    postingIds: string[],
    foundAt: Date,
    copies: Record<string, string[]> = {},
  ): Promise<number> {
    const chosen = await this.chooseCopies(
      tx,
      userId,
      [...new Set(postingIds)],
      copies,
      runId,
    );
    if (chosen.length === 0) {
      await this.leaveRunExcept(tx, userId, runId, []);
      return 0;
    }
    // A posting the user already has a row for cannot fail a foreign key
    // (deleting it deletes the row), so only the new ones are locked.
    const existing = await tx.userJobState.findMany({
      where: { auth0_user_id: userId, posting_id: { in: chosen } },
      select: { posting_id: true },
    });
    const known = new Set(existing.map((row) => row.posting_id));
    const unknown = chosen.filter((id) => !known.has(id));
    const present = new Set<string>();
    if (unknown.length > 0) {
      const stored = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "user_content"."job_postings"
        WHERE id = ANY(${unknown}::text[])
        ORDER BY id
        FOR KEY SHARE
      `;
      for (const row of stored) {
        present.add(row.id);
      }
    }
    const ids = chosen.filter((id) => known.has(id) || present.has(id));
    if (ids.length === 0) {
      await this.leaveRunExcept(tx, userId, runId, []);
      return 0;
    }

    const created = await tx.userJobState.createMany({
      data: ids.flatMap((postingId, rank) =>
        known.has(postingId)
          ? []
          : [
              {
                auth0_user_id: userId,
                posting_id: postingId,
                first_found_at: foundAt,
                last_found_at: foundAt,
                last_run_id: runId,
                relevance_rank: rank,
              },
            ],
      ),
      skipDuplicates: true,
    });

    const refoundIds: string[] = [];
    const refoundRanks: number[] = [];
    for (const [rank, postingId] of ids.entries()) {
      if (known.has(postingId)) {
        refoundIds.push(postingId);
        refoundRanks.push(rank);
      }
    }
    if (refoundIds.length > 0) {
      // The columns hold UTC timestamps. Prisma 7 binds a Date as UTC wall
      // time with no offset, which `::timestamptz` would read in the
      // session's time zone: the ISO string names the instant.
      await tx.$executeRaw`
        UPDATE "user_content"."user_job_states" AS s
        SET last_found_at = ${foundAt.toISOString()}::timestamptz AT TIME ZONE 'UTC',
            last_run_id = ${runId},
            relevance_rank = found.rank,
            updated_at = now() AT TIME ZONE 'UTC'
        FROM unnest(${refoundIds}::text[], ${refoundRanks}::int[])
          AS found(posting_id, rank)
        WHERE s.auth0_user_id = ${userId}
          AND s.posting_id = found.posting_id
          AND (s.last_run_id IS DISTINCT FROM ${runId}
            OR s.relevance_rank IS DISTINCT FROM found.rank)
      `;
    }

    await this.leaveRunExcept(tx, userId, runId, ids);
    return created.count;
  }

  /**
   * Takes the user's rows of the run `runId` out of it
   * (`last_run_id = NULL`) unless their posting is in `ids`.
   */
  private async leaveRunExcept(
    tx: Prisma.TransactionClient,
    userId: string,
    runId: string,
    ids: string[],
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE "user_content"."user_job_states"
      SET last_run_id = NULL
      WHERE auth0_user_id = ${userId}
        AND last_run_id = ${runId}
        AND NOT (posting_id = ANY(${ids}::text[]))
    `;
  }

  /**
   * The posting to record for each found job. A job with merged copies is
   * recorded under the copy whose feed row holds the most (see
   * {@link stateValue}: applied, then saved, then a tailored CV, then a
   * score, then a plain row; on a tie the copy already recorded under
   * `runId`, then the first of the kept posting and its copies), else the
   * kept posting, and skipped when any copy is hidden.
   * Jobs without copies are kept as they are. Search runs
   * ({@link recordSearchResults}) and the board import
   * (`BoardImportService.importBoard`) both record through it, so a job
   * the user has under one copy never gets a second row under another copy
   * found in the same read (only those are in `copies`).
   *
   * @param ids - the kept postings, in order
   * @param copies - other postings merged into a kept one, by its id
   * @param runId - the run recording, whose own rows win a tie
   * @returns the posting of each job not skipped, in the order of `ids`,
   *   each once
   */
  async chooseCopies(
    tx: Prisma.TransactionClient,
    userId: string,
    ids: string[],
    copies: Record<string, string[]>,
    runId: string,
  ): Promise<string[]> {
    const groups = new Map(
      ids.map((id) => [id, [id, ...(copies[id] ?? [])]] as const),
    );
    const candidates = [...groups.values()]
      .filter((group) => group.length > 1)
      .flat();
    if (candidates.length === 0) {
      return ids;
    }

    const states = await tx.userJobState.findMany({
      where: { auth0_user_id: userId, posting_id: { in: candidates } },
      select: {
        posting_id: true,
        hidden_at: true,
        applied_at: true,
        saved_at: true,
        tailored_cv_id: true,
        match_scored_at: true,
        last_run_id: true,
      },
    });
    const stateOf = new Map(states.map((state) => [state.posting_id, state]));
    const chosen: string[] = [];
    for (const [id, group] of groups) {
      if (group.length === 1) {
        chosen.push(id);
      } else if (!group.some((copy) => stateOf.get(copy)?.hidden_at)) {
        let best = id;
        let bestValue = -1;
        for (const copy of group) {
          const state = stateOf.get(copy);
          const value = state
            ? stateValue(state) * 2 + (state.last_run_id === runId ? 1 : 0)
            : -1;
          if (value > bestValue) {
            best = copy;
            bestValue = value;
          }
        }
        chosen.push(best);
      }
    }
    return [...new Set(chosen)];
  }

  /**
   * Caps the user's feed: of the rows beyond the newest
   * {@link FEED_MAX_POSTINGS} (in the relevance order of the feed: latest
   * `last_found_at` first), deletes those with no `saved_at`, `applied_at`,
   * `tailored_cv_id`, `hidden_at` or match score. Hidden rows stay, so a
   * hidden posting found again stays hidden.
   *
   * @returns how many rows were deleted
   */
  async pruneFeed(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<number> {
    return tx.$executeRaw`
      DELETE FROM "user_content"."user_job_states" AS s
      USING (
        SELECT id FROM "user_content"."user_job_states"
        WHERE auth0_user_id = ${userId}
        ORDER BY last_found_at DESC, relevance_rank ASC NULLS LAST, id ASC
        OFFSET ${FEED_MAX_POSTINGS}
      ) AS beyond
      WHERE s.id = beyond.id
        AND s.saved_at IS NULL
        AND s.applied_at IS NULL
        AND s.tailored_cv_id IS NULL
        AND s.hidden_at IS NULL
        AND s.match_score IS NULL
    `;
  }

  /**
   * Stores one posting's match score (overwriting any earlier one), with
   * the fingerprint of the profile the judge read and the scorer's version.
   * A posting no longer in the user's feed, or no longer scorable, is
   * skipped: an excerpt whose pasted description was removed after the
   * run's start check ({@link EXCERPT_ONLY_WHERE}) gets no score.
   *
   * @returns whether the row was written (false: skipped)
   */
  async writeScore(
    tx: Prisma.TransactionClient,
    userId: string,
    postingId: string,
    score: JobMatchScore,
    context: ScoreContext,
  ): Promise<boolean> {
    const overall = Math.round(score.overall);
    const { count } = await tx.userJobState.updateMany({
      where: {
        auth0_user_id: userId,
        posting_id: postingId,
        NOT: EXCERPT_ONLY_WHERE,
      },
      data: {
        match_overall: overall,
        match_tier: toMatchTier(overall),
        match_score: toStoredScore(score),
        match_scored_at: context.scoredAt,
        match_profile_fingerprint: score.profileFingerprint,
        match_content_hash: context.contentHash,
        match_scorer_version: MATCH_SCORER_VERSION,
      },
    });
    return count > 0;
  }
}
