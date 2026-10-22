import {
  JobProvider,
  PROVIDER_SEARCH_FILTERS,
  providerTraits,
} from './job-provider.interface';

const bare: JobProvider = {
  source: 'bare',
  search: () => Promise.resolve([]),
  getJob: () => Promise.resolve(null),
};

describe('providerTraits', () => {
  it('applies the defaults of every optional trait', () => {
    expect(providerTraits(bare)).toEqual({
      searchFilters: PROVIDER_SEARCH_FILTERS,
      queryLogTtlMs: undefined,
      attributionName: null,
      syndicationAllowed: false,
      publicBoard: true,
      metered: false,
      requiresClient: false,
      defaultSalaryCurrency: undefined,
      looseSearch: false,
    });
    expect(providerTraits(undefined)).toEqual(providerTraits(bare));
    expect(
      providerTraits({ ...bare, defaultSalaryCurrency: ' eur ' })
        .defaultSalaryCurrency,
    ).toBe('EUR');
  });

  it("keeps a provider's own traits", () => {
    expect(
      providerTraits({
        ...bare,
        supportedSearchFilters: ['country'],
        queryLogTtlMs: 60_000,
        attributionName: ' Careerjet ',
        syndicationAllowed: false,
        publicBoard: false,
        metered: true,
        requiresClient: true,
        looseSearch: true,
      }),
    ).toEqual({
      searchFilters: ['country'],
      queryLogTtlMs: 60_000,
      attributionName: 'Careerjet',
      syndicationAllowed: false,
      publicBoard: false,
      metered: true,
      requiresClient: true,
      looseSearch: true,
    });
  });

  it('keeps paging only for a provider that can search a page', () => {
    const paging = { pageSize: 20, maxPages: 10 };
    const searchPage = () => Promise.resolve({ listings: [], hasMore: false });

    expect(providerTraits(bare).paging).toBeUndefined();
    expect(providerTraits({ ...bare, paging }).paging).toBeUndefined();
    expect(providerTraits({ ...bare, paging, searchPage }).paging).toBe(paging);
  });

  it('allows syndication only for an explicit true', () => {
    expect(
      providerTraits({ ...bare, syndicationAllowed: true }).syndicationAllowed,
    ).toBe(true);
    expect(
      providerTraits({ ...bare, syndicationAllowed: undefined })
        .syndicationAllowed,
    ).toBe(false);
    expect(
      providerTraits({
        ...bare,
        syndicationAllowed: 'yes' as unknown as boolean,
      }).syndicationAllowed,
    ).toBe(false);
  });

  it('reads a blank attribution name as none', () => {
    expect(
      providerTraits({ ...bare, attributionName: '  ' }).attributionName,
    ).toBeNull();
  });
});
