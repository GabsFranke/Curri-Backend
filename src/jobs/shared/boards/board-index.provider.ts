import type {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderSearchFilter,
} from '../../interfaces/job-provider.interface';
import type { JobListing, SearchQuery } from '../../types/job.types';
import { queryWordAlternatives } from '../providers/feed-search.util';
import {
  BOARD_INDEX_PAGING,
  BoardIndexSearchService,
} from './board-index-search.service';
import type { BoardSite } from './board-sites';

/**
 * A provider of one board site (Greenhouse, Lever, Ashby,
 * SmartRecruiters): it answers from the board index once its site is warm
 * ({@link BoardIndexSearchService.searchPage}: `warm_at` set by the job,
 * `search_disabled` false, read once a minute), else from the site's live
 * feed path ({@link liveSearchPage}), as before the index.
 *
 * Both paths use the same match rule (`matchesSearch`, computed by the
 * index in SQL on the stored words), the `country` and `remote` filters,
 * and the site's `source` and external ids. The index answers with the
 * stored postings themselves (the job writes every board job into
 * `job_postings`), so the search stores nothing; the live path's
 * listings are upserted as any provider's. Traits shared by the four:
 * {@link BOARD_INDEX_PAGING} (the live path answers one page with no more
 * after it), the public board and no attribution. Each site states its
 * own `syndicationAllowed`: Greenhouse, Lever and Ashby say nothing about
 * it (true), SmartRecruiters' SAP API Policy limits use to its documented
 * one (false). A query without words is not searched
 * ({@link canSearch}). `getJob` is always null: the public detail page
 * reads the stored posting.
 */
export abstract class BoardIndexProvider implements JobProvider {
  abstract readonly source: BoardSite;
  abstract readonly syndicationAllowed: boolean;
  readonly publicBoard = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly paging = BOARD_INDEX_PAGING;

  protected constructor(private readonly index: BoardIndexSearchService) {}

  /** Whether the query has a word to match: a blank one matches nothing. */
  canSearch(query: SearchQuery): boolean {
    return queryWordAlternatives(query.query).length > 0;
  }

  /** Page 1 of {@link searchPage}. */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page from the index when the site is warm (its statement timeout
   * what is left of the call's `deadline`), else from the live path.
   *
   * @throws JobProviderError `http` when the index cannot be read or its
   *   search times out; the live path's own failures otherwise
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const indexed = await this.index.searchPage(this.source, query, {
      page: options.page,
      deadline: options.deadline,
    });
    return indexed ?? this.liveSearchPage(query, options);
  }

  /** Board jobs are searched, never fetched one by one: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The site's search before the index (its feeds, read live and cached),
   * for a site that is not warm: one page, `hasMore: false`; a later page
   * is empty.
   */
  protected abstract liveSearchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage>;
}
