import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type JobMatchRun } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { toMatchRunDto } from '../../dto/job.mappers';
import { runNotFound } from '../../dto/jobs-http-errors';
import { PROFILE_SECTIONS_REQUIRED } from '../core/jobs-dashboard.constants';
import { JobsBillingService } from '../jobs-billing.service';
import {
  JobsUserStateService,
  pendingPostingIds,
  pendingPostings,
} from '../jobs-user-state.service';
import {
  ACTIVE_RUN_STATUSES,
  ActiveMatchRunResponseDto,
  MatchRunDto,
  PostingScoreResponseDto,
  ScoreEstimateDto,
  ScoreSelection,
} from './dto/runs.dto';
import { MatchPricingService } from './match-pricing.service';
import {
  freeMatchUnavailable,
  MatchQueueService,
  queuePosition,
} from './match-queue.service';
import { ScoreSelectionResolver } from './score-selection.resolver';

/**
 * A `match-runs/estimate` or `match-runs` body: exactly one of `selection`
 * and the legacy `postingIds` (contract 3.2 `StartMatchRunRequest`).
 */
export interface MatchRunRequest {
  selection?: ScoreSelection | null;
  postingIds?: string[] | null;
}

/** `POST match-runs` input. */
export interface StartMatchRunInput extends MatchRunRequest {
  /** Only run as the free match; never fall back to a paid one. */
  expectFree?: boolean;
  /** The estimate the user agreed to (409 `ESTIMATE_CHANGED` above it). */
  maxCostCents?: number;
}

/**
 * The selection of a request; 400 unless exactly one of the two is sent
 * (`null` counts as not sent).
 */
export function requestedSelection(request: MatchRunRequest): ScoreSelection {
  if ((request.selection == null) === (request.postingIds == null)) {
    throw new BadRequestException(
      'Send exactly one of selection and postingIds.',
    );
  }
  return (
    request.selection ?? { kind: 'ids', postingIds: request.postingIds ?? [] }
  );
}

/**
 * Match runs (contract 3.3, 3.4; D5, D6): estimate, start, read and cancel
 * over the per-user queue ({@link MatchQueueService}), plus the per-card
 * Score button. Every read and start first recovers the user's running
 * runs whose worker died and pumps the lanes left idle.
 */
@Injectable()
export class MatchRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly billing: JobsBillingService,
    private readonly pricing: MatchPricingService,
    private readonly selections: ScoreSelectionResolver,
    private readonly queue: MatchQueueService,
  ) {}

  /**
   * `POST match-runs/estimate`: what starting `request` would queue and
   * cost now, after recovering the user's runs whose worker died (as a
   * start does, so the two agree). Makes no LLM call and takes no lock.
   *
   * @throws 400 unless exactly one of `selection` and `postingIds` is sent
   * @throws 404 `JOB_NOT_FOUND` when none of the ids is in the feed
   */
  async estimate(
    userId: string,
    request: MatchRunRequest,
  ): Promise<ScoreEstimateDto> {
    const selection = requestedSelection(request);
    await this.queue.recover(userId);
    const [
      freeMatchUsed,
      profileSectionsFilled,
      balanceCents,
      active,
      reading,
    ] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.userState.countFilledSections(userId),
      this.billing.getBalanceCents(userId),
      this.userState.activeRuns(this.prisma, userId),
      this.pricing.readingEstimate(userId),
    ]);
    const freeMatchEligible =
      profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED;
    // A refresh never uses the free match.
    const refresh = selection.kind === 'outdated';
    const free = !refresh && !freeMatchUsed && freeMatchEligible;
    const pending = pendingPostings(active);

    const resolved = await this.selections.resolve(userId, selection, {
      pending: new Set(pending.keys()),
      free,
    });
    const priced = await this.pricing.price(
      resolved.states,
      undefined,
      refresh ? { anyAge: true, freePostingIds: resolved.freePostingIds } : {},
    );
    const estimatedCostCents = free
      ? 0
      : this.billing.estimateRunCostCents(priced, { reading });
    const reserved = await this.userState.heldCents(
      this.prisma,
      userId,
      active,
    );
    const availableCents = Math.max(
      0,
      new Prisma.Decimal(balanceCents)
        .minus(reserved)
        .toDecimalPlaces(4)
        .toNumber(),
    );
    const cachedJobs = priced.filter((job) => job.cached).length;
    const bulk = active.filter((run) => run.lane === 'bulk');

    return {
      selectionKind: resolved.kind,
      totalJobs: priced.length,
      selectedJobs: priced.length,
      matchingJobs: resolved.matchingJobs,
      alreadyQueuedJobs: resolved.alreadyQueuedJobs,
      unscorableJobs: resolved.unscorableJobs,
      cachedJobs,
      uncachedJobs: priced.length - cachedJobs,
      alreadyScoredJobs: resolved.states.filter(
        (state) => state.match_scored_at !== null,
      ).length,
      free,
      freeMatchUsed,
      freeMatchEligible,
      profileSectionsFilled,
      maxJobs: resolved.cap,
      cap: resolved.cap,
      capped: resolved.capped,
      estimatedCostCents,
      balanceCents,
      reservedCents: reserved,
      availableCents,
      sufficientBalance: free || availableCents >= estimatedCostCents,
      affordableJobs: free
        ? priced.length
        : this.billing.largestAffordablePrefix(
            priced,
            availableCents,
            priced.length,
            { reading },
          ).jobs,
      queueAhead: {
        runs: bulk.length,
        jobs: bulk.reduce((sum, run) => sum + pendingPostingIds(run).length, 0),
      },
    };
  }

  /**
   * `POST match-runs` (202): resolves the selection again and queues it in
   * the bulk lane (`MatchQueueService.enqueue`, origin `manual`, or
   * `refresh` for an `outdated` selection). The free match is used when
   * it is available (at most 25 postings), never by a refresh.
   *
   * @throws 400 (one of selection and postingIds), `MATCH_LIMIT_EXCEEDED`
   * @throws 402 when the estimate is above the available balance
   * @throws 404 `JOB_NOT_FOUND`, `ACCOUNT_NOT_FOUND`
   * @throws 409 `NOTHING_TO_SCORE`, `MATCH_QUEUE_FULL`, `ESTIMATE_CHANGED`,
   *   `FREE_MATCH_UNAVAILABLE`
   */
  async start(userId: string, input: StartMatchRunInput): Promise<MatchRunDto> {
    const selection = requestedSelection(input);
    await this.queue.recover(userId);
    const queued = await this.enqueueSelection(userId, selection, {
      origin: selection.kind === 'outdated' ? 'refresh' : 'manual',
      expectFree: input.expectFree,
      maxCostCents: input.maxCostCents,
    });
    return toMatchRunDto(queued.run, queued.queuePosition);
  }

  /**
   * A search run's automatic free match (origin `auto`, `expectFree`): its
   * top postings, queued in the bulk lane before its auto-score run.
   */
  async startFreeMatch(
    userId: string,
    postingIds: string[],
    searchRunId: string,
  ): Promise<MatchRunDto> {
    await this.queue.recover(userId);
    const queued = await this.enqueueSelection(
      userId,
      { kind: 'ids', postingIds },
      { origin: 'auto', expectFree: true, searchRunId },
    );
    return toMatchRunDto(queued.run, queued.queuePosition);
  }

  /**
   * `POST postings/:postingId/score` (202): the per-card Score button
   * (`MatchQueueService.scoreCard`).
   */
  async scoreCard(
    userId: string,
    postingId: string,
  ): Promise<PostingScoreResponseDto> {
    await this.queue.recover(userId);
    const card = await this.queue.scoreCard(userId, postingId);
    return {
      postingId,
      scoring: card.scoring,
      run: toMatchRunDto(card.run, card.queuePosition),
    };
  }

  /**
   * `GET match-runs/active`: every queued or running run of the user, the
   * bulk lane first, each lane running first then in queue order; `run` is
   * the running bulk run, else the running single run, else the first
   * queued run.
   */
  async getActive(userId: string): Promise<ActiveMatchRunResponseDto> {
    await this.queue.recover(userId);
    const rows = await this.prisma.jobMatchRun.findMany({
      where: {
        auth0_user_id: userId,
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      orderBy: [{ lane: 'asc' }, { queue_seq: 'asc' }],
    });
    const ordered = [...rows].sort(
      (a, b) =>
        a.lane.localeCompare(b.lane) ||
        Number(b.status === 'running') - Number(a.status === 'running') ||
        a.queue_seq - b.queue_seq,
    );
    const runs = ordered.map((row) => toActiveDto(row, rows));
    const running = (lane: string) =>
      runs.find((run) => run.lane === lane && run.status === 'running');
    return {
      run:
        running('bulk') ??
        running('single') ??
        runs.find((run) => run.status === 'queued') ??
        null,
      runs,
    };
  }

  /**
   * `GET match-runs/:runId`.
   *
   * @throws 404 `RUN_NOT_FOUND` for an unknown run or another user's
   */
  async get(userId: string, runId: string): Promise<MatchRunDto> {
    await this.queue.recover(userId);
    const run = await this.prisma.jobMatchRun.findFirst({
      where: { id: runId, auth0_user_id: userId },
    });
    if (!run) {
      throw runNotFound();
    }
    return this.withPosition(run);
  }

  /**
   * `DELETE match-runs/:runId`: cancels a queued run.
   *
   * @throws 404 `RUN_NOT_FOUND`; 409 `RUN_NOT_CANCELLABLE` once it runs
   */
  async cancel(userId: string, runId: string): Promise<MatchRunDto> {
    return toMatchRunDto(await this.queue.cancel(userId, runId));
  }

  /** Resolves `selection` and queues it (see {@link start}). */
  private async enqueueSelection(
    userId: string,
    selection: ScoreSelection,
    options: {
      origin: 'manual' | 'auto' | 'refresh';
      expectFree?: boolean;
      maxCostCents?: number;
      searchRunId?: string;
    },
  ) {
    const [freeMatchUsed, profileSectionsFilled, active] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.userState.countFilledSections(userId),
      this.userState.activeRuns(this.prisma, userId),
    ]);
    const refresh = options.origin === 'refresh';
    const freeEligible =
      !refresh &&
      !freeMatchUsed &&
      profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED;
    if (options.expectFree && !freeEligible) {
      throw freeMatchUnavailable(
        refresh
          ? 'A refresh never uses the free match.'
          : freeMatchUsed
            ? 'The free match has already been used.'
            : `Fill at least ${PROFILE_SECTIONS_REQUIRED} profile sections to unlock the free match.`,
      );
    }

    const pending = pendingPostings(active);
    const resolved = await this.selections.resolve(userId, selection, {
      pending: new Set(pending.keys()),
      free: freeEligible,
    });
    const queuedIds =
      selection.kind === 'ids'
        ? selection.postingIds.filter((id) => pending.has(id))
        : [];
    return this.queue.enqueue(userId, {
      origin: options.origin,
      states: resolved.states,
      notFound: resolved.notFound,
      queuedIds,
      alreadyQueued: resolved.alreadyQueuedJobs,
      unscorable: resolved.unscorableJobs,
      selection: resolved.json,
      freeEligible,
      expectFree: options.expectFree,
      maxCostCents: options.maxCostCents,
      searchRunId: options.searchRunId,
      freePostingIds: resolved.freePostingIds,
    });
  }

  /** A run as `MatchRun`, with its queue position while queued. */
  private async withPosition(run: JobMatchRun): Promise<MatchRunDto> {
    if (run.status !== 'queued') {
      return toMatchRunDto(run);
    }
    const ahead = await this.prisma.jobMatchRun.count({
      where: {
        auth0_user_id: run.auth0_user_id,
        lane: run.lane,
        status: 'queued',
        queue_seq: { lte: run.queue_seq },
      },
    });
    return toMatchRunDto(run, ahead);
  }
}

/** One of the user's active runs as `MatchRun`, positioned among `all`. */
function toActiveDto(run: JobMatchRun, all: JobMatchRun[]): MatchRunDto {
  return toMatchRunDto(
    run,
    run.status === 'queued' ? queuePosition(all, run) : null,
  );
}
