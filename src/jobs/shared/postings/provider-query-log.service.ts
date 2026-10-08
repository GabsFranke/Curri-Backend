import { Injectable } from '@nestjs/common';
import type { ProviderQueryFetch } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { queryKey as toQueryKey } from '../../dashboard/query-dedupe.util';
import { isUniqueViolation } from './job-postings.service';
import { queryLogTtlMs } from './posting.constants';
import { normalizeSource } from './posting.mapper';

/**
 * The provider-side filter part of a query-log key. Only `remote: true`
 * narrows a provider call; every other filter is applied after the fetch.
 */
export type QueryFilterKey = '' | 'remote=true';

/**
 * Shared provider query log (`provider_query_fetches`, no user id): which
 * postings one provider returned for one query, and when.
 *
 * It is the cross-instance, restart-safe search cache. A `(source, query,
 * filter)` fetched within the TTL (`JOBS_QUERY_LOG_TTL_MINUTES`, default 15)
 * is served from the stored posting ids instead of calling the provider.
 */
@Injectable()
export class ProviderQueryLogService {
  /** Freshness window in milliseconds. */
  readonly ttlMs = queryLogTtlMs();

  constructor(private readonly prisma: PrismaService) {}

  /** Log key of a query: whitespace collapsed, trimmed, lowercased. */
  queryKey(query: string): string {
    return toQueryKey(query);
  }

  /** Log key of the provider-side filters: `'remote=true'` or `''`. */
  filterKey(filters?: { remote?: boolean } | null): QueryFilterKey {
    return filters?.remote === true ? 'remote=true' : '';
  }

  /**
   * The log entry for this provider and query when it was fetched less than
   * the TTL before `now`, else `null`.
   */
  async getFresh(
    source: string,
    query: string,
    filterKey: QueryFilterKey,
    now: Date = new Date(),
  ): Promise<ProviderQueryFetch | null> {
    const row = await this.prisma.providerQueryFetch.findUnique({
      where: {
        source_query_key_filter_key: {
          source: normalizeSource(source),
          query_key: toQueryKey(query),
          filter_key: filterKey,
        },
      },
    });
    return row && row.fetched_at.getTime() > now.getTime() - this.ttlMs
      ? row
      : null;
  }

  /**
   * Stores the postings one successful provider call returned, in provider
   * order. Only call it for successful fetches: a failure must be retried.
   *
   * A unique violation means another instance recorded the same query at the
   * same moment; its entry is just as fresh, so it is kept.
   */
  async record(
    source: string,
    query: string,
    filterKey: QueryFilterKey,
    postingIds: string[],
    fetchedAt: Date = new Date(),
  ): Promise<void> {
    const key = {
      source: normalizeSource(source),
      query_key: toQueryKey(query),
      filter_key: filterKey,
    };
    try {
      await this.prisma.providerQueryFetch.upsert({
        where: { source_query_key_filter_key: key },
        create: { ...key, posting_ids: postingIds, fetched_at: fetchedAt },
        update: { posting_ids: postingIds, fetched_at: fetchedAt },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
    }
  }

  /**
   * How many provider requests a search of `queries` against `sources` would
   * make: the distinct `(source, query)` pairs with no fresh log entry, or
   * every pair when `refresh` is set. Blank queries do not count.
   */
  async countMisses(
    queries: string[],
    sources: string[],
    filterKey: QueryFilterKey,
    refresh: boolean,
    now: Date = new Date(),
  ): Promise<number> {
    const keys = [...new Set((queries ?? []).map(toQueryKey))].filter(Boolean);
    const sourceIds = [...new Set((sources ?? []).map(normalizeSource))].filter(
      Boolean,
    );
    const pairs = keys.length * sourceIds.length;
    if (pairs === 0 || refresh) {
      return pairs;
    }

    const fresh = await this.prisma.providerQueryFetch.count({
      where: {
        source: { in: sourceIds },
        query_key: { in: keys },
        filter_key: filterKey,
        fetched_at: { gt: new Date(now.getTime() - this.ttlMs) },
      },
    });
    return Math.max(0, pairs - fresh);
  }

  /** Deletes log entries fetched before `date`; returns how many. */
  async deleteOlderThan(date: Date): Promise<number> {
    const { count } = await this.prisma.providerQueryFetch.deleteMany({
      where: { fetched_at: { lt: date } },
    });
    return count;
  }
}
