import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { salaryMinInUsd } from '../dashboard/feed/feed-query.builder';
import { ExchangeRatesService } from '../shared/currency/exchange-rates.service';
import {
  postedWindow,
  postedWindowCondition,
  postingFilterConditions,
  termConditionsSql,
} from '../shared/feed/posting-feed.query';
import type { JobBoardFeedQueryDto } from './dto/job-board-query.dto';

/**
 * Resolves a board request's filters over a base set of posting ids (the
 * latest jobs, or a search's jobs) to a `job_postings` where, in the three
 * steps of the dashboard's `FeedWhereResolver`:
 * 1. the salary minimum converted to annual USD ({@link salaryMinInUsd});
 * 2. the free-text filters, resolved by one raw query over the base ids,
 *    made only when the request sets one;
 * 3. `id IN base` with a description (a search may find a posting still
 *    waiting for its text, whose detail answers 404), and every posting
 *    condition: an explicit `datePosted` window (an absent one sets none,
 *    and the base sets no age rule either: the board shows open jobs of
 *    every age), then
 *    {@link postingFilterConditions}, then the free-text ids.
 * Database reads only.
 */
@Injectable()
export class JobBoardWhereResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: ExchangeRatesService,
  ) {}

  /**
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no exchange
   *   rate
   */
  async resolve(
    baseIds: readonly string[],
    params: JobBoardFeedQueryDto,
    now: Date,
  ): Promise<Prisma.JobPostingWhereInput> {
    let salaryMinUsd: number | undefined;
    if (
      params.salaryCurrency !== undefined ||
      typeof params.salaryMin === 'number'
    ) {
      const rate = await this.rates.rateFor(params.salaryCurrency ?? 'USD');
      salaryMinUsd = salaryMinInUsd(params, () => rate);
    }
    const termIds = await this.termIds(baseIds, params);
    const window = postedWindow(params.datePosted, null, now);
    return {
      id: { in: [...baseIds] },
      description: { not: '' },
      AND: [
        ...(window ? [postedWindowCondition(window)] : []),
        ...postingFilterConditions(params, { now, salaryMinUsd }),
        ...(termIds ? [{ id: { in: termIds } }] : []),
      ],
    };
  }

  /**
   * The base ids matching every free-text filter of `params`; undefined
   * (no query made) when it sets none.
   */
  private async termIds(
    baseIds: readonly string[],
    params: JobBoardFeedQueryDto,
  ): Promise<string[] | undefined> {
    const conditions = termConditionsSql(params, 'p');
    if (conditions.length === 0) {
      return undefined;
    }
    if (baseIds.length === 0) {
      return [];
    }
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT p.id
        FROM "user_content"."job_postings" p
        WHERE p.id = ANY(${[...baseIds]}::text[])
          AND ${Prisma.join(conditions, ' AND ')}
      `,
    );
    return rows.map((row) => row.id);
  }
}
