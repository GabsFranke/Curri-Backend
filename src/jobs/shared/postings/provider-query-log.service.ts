import { Injectable } from '@nestjs/common';
import type { ProviderQueryFetch } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { isCountryCode } from '../countries/countries.util';
import { queryKey as toQueryKey } from '../query-dedupe.util';
import { isUniqueViolation } from './job-postings.service';
import { queryLogTtlMs } from './posting.constants';
import { normalizeSource } from './posting.mapper';

/**
 * The provider-side filter part of a query-log key: `key=value` pairs in
 * alphabetical order joined by `&`, `''` for none. Only the country (an ISO
 * code) and `remote: true` narrow a provider call; every other filter is
 * applied after the fetch. E.g. `''`, `'remote=true'`, `'country=AR'`,
 * `'country=AR&remote=true'`. An entry holding a partial answer of a
 * provider that pages (page 1 only, or a run's pages up to an early stop)
 * ends in {@link PARTIAL_FILTER_KEY_SUFFIX}.
 */
export type QueryFilterKey = string;

/**
 * Appended to a {@link QueryFilterKey} for an entry that holds a partial
 * answer of a provider that pages for a signed-in run: page 1 only (the
 * public board, `gather` and the legacy `search`, reads one page per
 * search), or the pages a run read before its paging stopped early (the
 * paging share of its budget spent, its deadline passed, or a page that
 * failed). A run with the same words and Location must not take such an
 * entry for its whole answer. A lookup that will not page reads the full
 * key first and then this one; a lookup that pages, and the run estimate
 * ({@link countMisses} with the full keys), read the full key only, so a
 * partial entry is a miss for them. Only a fetch that reached its natural
 * end is logged under the full key: the provider said no more pages
 * follow, the run read its max pages, or a page had nothing recent or
 * nothing new (`JobSearchService.fetchMorePages`), which any run with the
 * same words would meet too. So is the one page of a provider that never
 * pages (no paging, or one page at most). No filter key holds a `#`, so
 * the two never collide.
 */
export const PARTIAL_FILTER_KEY_SUFFIX = '#partial';

/** A provider in {@link ProviderQueryLogService.countMisses}. */
export interface QueryLogSource {
  source: string;
  /** Freshness of its entries; default the log TTL. */
  ttlMs?: number;
}

/**
 * Shared provider query log (`provider_query_fetches`, no user id): which
 * postings one provider returned for one query, and when.
 *
 * It is the cross-instance, restart-safe search cache. A `(source, query,
 * filter)` fetched within the TTL is served from the stored posting ids
 * instead of calling the provider. The TTL is the provider's
 * `queryLogTtlMs` when the caller passes one, else
 * `JOBS_QUERY_LOG_TTL_MINUTES` (default 15).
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

  /**
   * Log key of the provider-side filters ({@link QueryFilterKey}): the
   * country when it is an ISO code, and `remote` when it is `true`.
   */
  filterKey(
    filters?: { remote?: boolean; country?: string } | null,
  ): QueryFilterKey {
    const parts: string[] = [];
    if (isCountryCode(filters?.country)) {
      parts.push(`country=${filters.country}`);
    }
    if (filters?.remote === true) {
      parts.push('remote=true');
    }
    return parts.join('&');
  }

  /**
   * The log entry for this provider and query when it was fetched less than
   * `ttlMs` (default the log TTL) before `now`, else `null`.
   */
  async getFresh(
    source: string,
    query: string,
    filterKey: QueryFilterKey,
    now: Date = new Date(),
    ttlMs: number = this.ttlMs,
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
    return row && row.fetched_at.getTime() > now.getTime() - ttlMs ? row : null;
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
   * make, once per filter key (one per Location): the distinct `(source,
   * query, filter key)` triples with no fresh log entry (each source by its
   * own TTL), or every triple when `refresh` is set. Blank queries do not
   * count. One count query per distinct TTL. Only the keys passed count, so
   * with full keys an entry under a partial key
   * ({@link PARTIAL_FILTER_KEY_SUFFIX}) is a miss.
   */
  async countMisses(
    queries: string[],
    sources: QueryLogSource[],
    filterKeys: QueryFilterKey[],
    refresh: boolean,
    now: Date = new Date(),
  ): Promise<number> {
    const keys = [...new Set((queries ?? []).map(toQueryKey))].filter(Boolean);
    const filters = [...new Set(filterKeys ?? [])];
    const ttlBySource = new Map<string, number>();
    for (const { source, ttlMs } of sources ?? []) {
      const id = normalizeSource(source);
      if (id && !ttlBySource.has(id)) {
        ttlBySource.set(id, ttlMs ?? this.ttlMs);
      }
    }
    const triples = keys.length * ttlBySource.size * filters.length;
    if (triples === 0 || refresh) {
      return triples;
    }

    const sourcesByTtl = new Map<number, string[]>();
    for (const [id, ttl] of ttlBySource) {
      sourcesByTtl.set(ttl, [...(sourcesByTtl.get(ttl) ?? []), id]);
    }
    let fresh = 0;
    for (const [ttl, sourceIds] of sourcesByTtl) {
      fresh += await this.prisma.providerQueryFetch.count({
        where: {
          source: { in: sourceIds },
          query_key: { in: keys },
          filter_key: { in: filters },
          fetched_at: { gt: new Date(now.getTime() - ttl) },
        },
      });
    }
    return Math.max(0, triples - fresh);
  }

  /** Deletes log entries fetched before `date`; returns how many. */
  async deleteOlderThan(date: Date): Promise<number> {
    const { count } = await this.prisma.providerQueryFetch.deleteMany({
      where: { fetched_at: { lt: date } },
    });
    return count;
  }
}
