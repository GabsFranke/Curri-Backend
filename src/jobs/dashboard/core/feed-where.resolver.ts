import { Injectable } from '@nestjs/common';
import type { JobSearchRun } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import type { FeedQueryDto } from '../feed/dto/feed.dto';
import {
  buildFeedQuery,
  buildTermMatchQuery,
  FeedQuery,
  salaryMinInUsd,
} from '../feed/feed-query.builder';

/** The columns of the search run whose jobs view `all` shows. */
export type FeedSearchRun = Pick<JobSearchRun, 'id' | 'started_at'>;

/**
 * Resolves a feed request (view, filters, sort, paging) to its Prisma
 * query, the one implementation behind the feed and the scoring selections:
 * 1. the search run whose jobs view `all` shows
 *    ({@link newestSearchRun}), read only for view `all`;
 * 2. the salary minimum converted to annual USD ({@link salaryMinInUsd});
 * 3. the free-text filters, resolved by one raw query
 *    ({@link buildTermMatchQuery}), made only when the request sets one;
 * 4. {@link buildFeedQuery}.
 * Database reads only.
 */
@Injectable()
export class FeedWhereResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: ExchangeRatesService,
  ) {}

  /**
   * @param searchRun - the run whose jobs view `all` shows: by default the
   *   user's newest ({@link newestSearchRun}); null = every row
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no exchange
   *   rate
   */
  async resolve(
    userId: string,
    params: FeedQueryDto,
    now: Date = new Date(),
    searchRun?: FeedSearchRun | null,
  ): Promise<FeedQuery> {
    let searchRunId: string | undefined;
    if ((params.view ?? 'all') === 'all') {
      const run =
        searchRun === undefined
          ? await this.newestSearchRun(userId)
          : searchRun;
      searchRunId = run?.id;
    }
    let salaryMinUsd: number | undefined;
    if (
      params.salaryCurrency !== undefined ||
      typeof params.salaryMin === 'number'
    ) {
      const rate = await this.rates.rateFor(params.salaryCurrency ?? 'USD');
      salaryMinUsd = salaryMinInUsd(params, () => rate);
    }
    const termMatchIds = await this.termMatchIds(
      userId,
      params,
      now,
      searchRunId,
    );
    return buildFeedQuery(params, {
      userId,
      now,
      termMatchIds,
      salaryMinUsd,
      ...(searchRunId !== undefined ? { searchRunId } : {}),
    });
  }

  /**
   * The search run whose jobs view `all` shows: the user's newest by
   * creation, whatever its status (one still queued has no jobs yet; a
   * running one has those its sources have answered so far, recorded as
   * they answer; one that failed has none), or null
   * when the user never searched. A board import counts as a search
   * (`BoardImportService`).
   */
  newestSearchRun(userId: string): Promise<FeedSearchRun | null> {
    return this.prisma.jobSearchRun.findFirst({
      where: { auth0_user_id: userId },
      orderBy: { created_at: 'desc' },
      select: { id: true, started_at: true },
    });
  }

  /**
   * Ids of the user's postings matching every free-text filter of `params`;
   * undefined (no query made) when it sets none.
   */
  private async termMatchIds(
    userId: string,
    params: FeedQueryDto,
    now: Date,
    searchRunId: string | undefined,
  ): Promise<string[] | undefined> {
    const sql = buildTermMatchQuery(userId, params, now, searchRunId);
    if (!sql) {
      return undefined;
    }
    const rows =
      await this.prisma.$queryRaw<Array<{ posting_id: string }>>(sql);
    return rows.map((row) => row.posting_id);
  }
}
