import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import type { FeedQueryDto } from '../feed/dto/feed.dto';
import {
  buildFeedQuery,
  buildTermMatchQuery,
  FeedQuery,
  salaryMinInUsd,
} from '../feed/feed-query.builder';

/**
 * Resolves a feed request (view, filters, sort, paging) to its Prisma
 * query, the one implementation behind the feed and the scoring selections:
 * 1. the salary minimum converted to annual USD ({@link salaryMinInUsd});
 * 2. the free-text filters, resolved by one raw query
 *    ({@link buildTermMatchQuery}), made only when the request sets one;
 * 3. {@link buildFeedQuery}.
 * Database reads only.
 */
@Injectable()
export class FeedWhereResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: ExchangeRatesService,
  ) {}

  /**
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no exchange
   *   rate
   */
  async resolve(
    userId: string,
    params: FeedQueryDto,
    now: Date = new Date(),
  ): Promise<FeedQuery> {
    let salaryMinUsd: number | undefined;
    if (
      params.salaryCurrency !== undefined ||
      typeof params.salaryMin === 'number'
    ) {
      const rate = await this.rates.rateFor(params.salaryCurrency ?? 'USD');
      salaryMinUsd = salaryMinInUsd(params, () => rate);
    }
    const termMatchIds = await this.termMatchIds(userId, params, now);
    return buildFeedQuery(params, { userId, now, termMatchIds, salaryMinUsd });
  }

  /**
   * Ids of the user's postings matching every free-text filter of `params`;
   * undefined (no query made) when it sets none.
   */
  private async termMatchIds(
    userId: string,
    params: FeedQueryDto,
    now: Date,
  ): Promise<string[] | undefined> {
    const sql = buildTermMatchQuery(userId, params, now);
    if (!sql) {
      return undefined;
    }
    const rows =
      await this.prisma.$queryRaw<Array<{ posting_id: string }>>(sql);
    return rows.map((row) => row.posting_id);
  }
}
