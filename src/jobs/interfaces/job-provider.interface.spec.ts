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
      syndicationAllowed: true,
      publicBoard: true,
      requiresClient: false,
      defaultSalaryCurrency: undefined,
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
        requiresClient: true,
      }),
    ).toEqual({
      searchFilters: ['country'],
      queryLogTtlMs: 60_000,
      attributionName: 'Careerjet',
      syndicationAllowed: false,
      publicBoard: false,
      requiresClient: true,
    });
  });

  it('keeps paging only for a provider that can search a page', () => {
    const paging = { pageSize: 20, maxPages: 10 };
    const searchPage = () => Promise.resolve({ listings: [], hasMore: false });

    expect(providerTraits(bare).paging).toBeUndefined();
    expect(providerTraits({ ...bare, paging }).paging).toBeUndefined();
    expect(providerTraits({ ...bare, paging, searchPage }).paging).toBe(paging);
  });

  it('reads a blank attribution name as none', () => {
    expect(
      providerTraits({ ...bare, attributionName: '  ' }).attributionName,
    ).toBeNull();
  });
});
