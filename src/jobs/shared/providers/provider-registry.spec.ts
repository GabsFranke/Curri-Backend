import { ProviderRegistry } from './provider-registry';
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
        source: 'provider-a',
      },
    ];
  }
}

class FakeProviderB implements JobProvider {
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

    it('should allow registering the same provider instance multiple times', () => {
      const provider = new FakeProviderA();

      registry.register(provider);
      registry.register(provider);

      expect(registry.getAll()).toEqual([provider, provider]);
    });

    it('should register different instances of the same provider class', () => {
      const providerA1 = new FakeProviderA();
      const providerA2 = new FakeProviderA();

      registry.register(providerA1);
      registry.register(providerA2);

      expect(registry.getAll()).toHaveLength(2);
      expect(registry.getAll()[0]).toBe(providerA1);
      expect(registry.getAll()[1]).toBe(providerA2);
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
        new FakeProviderA(),
        new FakeProviderB(),
        new FakeProviderA(),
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
});
