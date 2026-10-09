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
    });
    expect(providerTraits(undefined)).toEqual(providerTraits(bare));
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

  it('reads a blank attribution name as none', () => {
    expect(
      providerTraits({ ...bare, attributionName: '  ' }).attributionName,
    ).toBeNull();
  });
});
