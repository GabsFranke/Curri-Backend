import { ProviderRegistry, listingTermsOf } from './provider-registry';
import { JobProvider } from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';

// Mock logger to suppress console output during tests
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

/** Fake provider implementation for testing */
class FakeProviderA implements JobProvider {
  constructor(readonly source: string = 'provider-a') {}

  async search(_query: SearchQuery): Promise<JobListing[]> {
    return [
      {
        id: 'a-1',
        title: 'Job from Provider A',
        company: 'ACME Corp',
        description: 'A great job',
        url: 'https://example.com/jobs/1',
        location: 'Remote',
        postedDate: new Date(),
        source: this.source,
      },
    ];
  }

  async getJob(_externalId: string): Promise<JobListing | null> {
    return null;
  }
}

class FakeProviderB implements JobProvider {
  readonly source = 'provider-b';

  async search(_query: SearchQuery): Promise<JobListing[]> {
    return [
      {
        id: 'b-1',
        title: 'Job from Provider B',
        company: 'Beta Inc',
        description: 'Another great job',
        url: 'https://example.com/jobs/2',
        location: 'New York, NY',
        postedDate: new Date(),
        source: 'provider-b',
      },
    ];
  }

  async getJob(_externalId: string): Promise<JobListing | null> {
    return null;
  }
}

describe('ProviderRegistry', () => {
  let registry: ProviderRegistry;

  beforeEach(() => {
    registry = new ProviderRegistry();
  });

  describe('register', () => {
    it('should register a single provider', () => {
      const provider = new FakeProviderA();

      registry.register(provider);

      expect(registry.getAll()).toEqual([provider]);
    });

    it('should register multiple providers in order', () => {
      const providerA = new FakeProviderA();
      const providerB = new FakeProviderB();

      registry.register(providerA);
      registry.register(providerB);

      expect(registry.getAll()).toEqual([providerA, providerB]);
    });

    it('should reject registering the same provider instance twice', () => {
      const provider = new FakeProviderA();

      registry.register(provider);

      expect(() => registry.register(provider)).toThrow(
        'A job provider for source "provider-a" is already registered',
      );
      expect(registry.getAll()).toEqual([provider]);
    });

    it('should reject a second provider with the same source, case-insensitively', () => {
      registry.register(new FakeProviderA('provider-a'));

      expect(() => registry.register(new FakeProviderA('Provider-A'))).toThrow(
        /already registered/,
      );
      expect(registry.getAll()).toHaveLength(1);
    });

    it('should accept two instances of one class with distinct sources', () => {
      const first = new FakeProviderA('alpha');
      const second = new FakeProviderA('beta');

      registry.register(first);
      registry.register(second);

      expect(registry.getAll()).toEqual([first, second]);
    });

    it('should reject a provider without a source id', () => {
      expect(() => registry.register(new FakeProviderA('  '))).toThrow(
        /has no source id/,
      );
      expect(registry.getAll()).toEqual([]);
    });
  });

  describe('getAll', () => {
    it('should return empty array when no providers registered', () => {
      expect(registry.getAll()).toEqual([]);
    });

    it('should return a copy, not the internal array reference', () => {
      const provider = new FakeProviderA();
      registry.register(provider);

      const result = registry.getAll();
      result.push(new FakeProviderB());

      // Internal state should be unchanged
      expect(registry.getAll()).toHaveLength(1);
    });

    it('should maintain registration order', () => {
      const providers: JobProvider[] = [
        new FakeProviderA('first'),
        new FakeProviderB(),
        new FakeProviderA('third'),
      ];

      providers.forEach((p) => registry.register(p));

      const result = registry.getAll();
      expect(result).toHaveLength(3);
      expect(result[0]).toBe(providers[0]);
      expect(result[1]).toBe(providers[1]);
      expect(result[2]).toBe(providers[2]);
    });

    it('should allow callers to invoke search on registered providers', async () => {
      const provider = new FakeProviderA();
      registry.register(provider);

      const [registeredProvider] = registry.getAll();
      const results = await registeredProvider.search({
        query: 'test',
      });

      expect(results).toHaveLength(1);
      expect(results[0].source).toBe('provider-a');
    });
  });

  describe('get', () => {
    it('should return the provider registered for a source', () => {
      const providerA = new FakeProviderA();
      const providerB = new FakeProviderB();
      registry.register(providerA);
      registry.register(providerB);

      expect(registry.get('provider-b')).toBe(providerB);
      expect(registry.get('provider-a')).toBe(providerA);
    });

    it('should look sources up case-insensitively and ignore surrounding space', () => {
      const provider = new FakeProviderA();
      registry.register(provider);

      expect(registry.get(' PROVIDER-A ')).toBe(provider);
    });

    it('should return undefined for an unknown or empty source', () => {
      registry.register(new FakeProviderA());

      expect(registry.get('nope')).toBeUndefined();
      expect(registry.get('')).toBeUndefined();
    });
  });

  describe('getSources', () => {
    it('should list lowercase source ids in registration order', () => {
      registry.register(new FakeProviderB());
      registry.register(new FakeProviderA('Fixture'));

      expect(registry.getSources()).toEqual(['provider-b', 'fixture']);
    });

    it('should return an empty list when nothing is registered', () => {
      expect(registry.getSources()).toEqual([]);
    });
  });

  describe('listing terms', () => {
    const attributed = Object.assign(new FakeProviderA('board'), {
      attributionName: 'Board',
      syndicationAllowed: false,
    });

    it('defaults to no attribution and no syndication', () => {
      expect(listingTermsOf(new FakeProviderA())).toEqual({
        attributionName: null,
        syndicationAllowed: false,
      });
      expect(listingTermsOf(undefined)).toEqual({
        attributionName: null,
        syndicationAllowed: false,
      });
      expect(
        listingTermsOf(
          Object.assign(new FakeProviderA(), { syndicationAllowed: true }),
        ).syndicationAllowed,
      ).toBe(true);
      expect(
        listingTermsOf(
          Object.assign(new FakeProviderA(), { attributionName: '  ' }),
        ).attributionName,
      ).toBeNull();
    });

    it('reads the terms of a registered provider, case-insensitively', () => {
      registry.register(attributed);

      expect(registry.getListingTerms('BOARD')).toEqual({
        attributionName: 'Board',
        syndicationAllowed: false,
      });
      expect(registry.getListingTerms('unknown')).toEqual({
        attributionName: null,
        syndicationAllowed: false,
      });
    });

    it('knows a described provider for its terms only', () => {
      registry.describe(attributed);

      expect(registry.getListingTerms('board').attributionName).toBe('Board');
      expect(registry.get('board')).toBeUndefined();
      expect(registry.getSources()).toEqual([]);
      expect(registry.getAll()).toEqual([]);
    });
  });
});
