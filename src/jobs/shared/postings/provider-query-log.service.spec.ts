import { Prisma, ProviderQueryFetch } from '@prisma/client';
import { QUERY_LOG_TTL_MS, queryLogTtlMs } from './posting.constants';
import { ProviderQueryLogService } from './provider-query-log.service';

const NOW = new Date('2026-10-08T12:00:00.000Z');

function fetchRow(
  overrides: Partial<ProviderQueryFetch> = {},
): ProviderQueryFetch {
  return {
    id: 'fetch-1',
    source: 'jsearch',
    query_key: 'react developer',
    filter_key: '',
    posting_ids: ['p1', 'p2'],
    fetched_at: new Date(NOW.getTime() - 60_000),
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function build() {
  const prisma = {
    providerQueryFetch: {
      findUnique: jest.fn(),
      upsert: jest.fn().mockResolvedValue(undefined),
      count: jest.fn(),
      deleteMany: jest.fn(),
    },
  };
  const service = new ProviderQueryLogService(prisma as never);
  return { service, prisma };
}

describe('ProviderQueryLogService', () => {
  const originalTtl = process.env.JOBS_QUERY_LOG_TTL_MINUTES;

  afterEach(() => {
    if (originalTtl === undefined) {
      delete process.env.JOBS_QUERY_LOG_TTL_MINUTES;
    } else {
      process.env.JOBS_QUERY_LOG_TTL_MINUTES = originalTtl;
    }
  });

  describe('keys', () => {
    it('normalizes the query text like the draft does', () => {
      const { service } = build();

      expect(service.queryKey('  React\n  Developer ')).toBe('react developer');
    });

    it('keys only remote=true as a provider-side filter', () => {
      const { service } = build();

      expect(service.filterKey({ remote: true })).toBe('remote=true');
      expect(service.filterKey({ remote: false })).toBe('');
      expect(service.filterKey({})).toBe('');
      expect(service.filterKey(null)).toBe('');
      expect(service.filterKey()).toBe('');
    });
  });

  describe('TTL', () => {
    it('defaults to 15 minutes', () => {
      delete process.env.JOBS_QUERY_LOG_TTL_MINUTES;

      expect(QUERY_LOG_TTL_MS).toBe(15 * 60 * 1000);
      expect(build().service.ttlMs).toBe(QUERY_LOG_TTL_MS);
    });

    it('reads JOBS_QUERY_LOG_TTL_MINUTES when the service is built', () => {
      process.env.JOBS_QUERY_LOG_TTL_MINUTES = '5';

      expect(build().service.ttlMs).toBe(5 * 60 * 1000);
    });

    it.each(['', 'abc', '2.5', '0', '-3'])(
      'falls back to the default for %p',
      (raw) => {
        expect(queryLogTtlMs(raw)).toBe(QUERY_LOG_TTL_MS);
      },
    );
  });

  describe('getFresh', () => {
    it('returns an entry fetched within the TTL, looked up by its normalized key', async () => {
      const { service, prisma } = build();
      const stored = fetchRow();
      prisma.providerQueryFetch.findUnique.mockResolvedValue(stored);

      await expect(
        service.getFresh(' JSearch ', 'React  Developer', '', NOW),
      ).resolves.toBe(stored);
      expect(prisma.providerQueryFetch.findUnique).toHaveBeenCalledWith({
        where: {
          source_query_key_filter_key: {
            source: 'jsearch',
            query_key: 'react developer',
            filter_key: '',
          },
        },
      });
    });

    it('ignores an entry as old as the TTL', async () => {
      const { service, prisma } = build();
      prisma.providerQueryFetch.findUnique.mockResolvedValue(
        fetchRow({ fetched_at: new Date(NOW.getTime() - QUERY_LOG_TTL_MS) }),
      );

      await expect(
        service.getFresh('jsearch', 'react developer', '', NOW),
      ).resolves.toBeNull();
    });

    it('returns null when nothing was logged', async () => {
      const { service, prisma } = build();
      prisma.providerQueryFetch.findUnique.mockResolvedValue(null);

      await expect(
        service.getFresh('jsearch', 'react', 'remote=true', NOW),
      ).resolves.toBeNull();
    });
  });

  describe('record', () => {
    it('upserts the entry on its unique key', async () => {
      const { service, prisma } = build();

      await service.record(
        'JSearch',
        ' React ',
        'remote=true',
        ['p2', 'p1'],
        NOW,
      );

      const key = {
        source: 'jsearch',
        query_key: 'react',
        filter_key: 'remote=true',
      };
      expect(prisma.providerQueryFetch.upsert).toHaveBeenCalledWith({
        where: { source_query_key_filter_key: key },
        create: { ...key, posting_ids: ['p2', 'p1'], fetched_at: NOW },
        update: { posting_ids: ['p2', 'p1'], fetched_at: NOW },
      });
    });

    it('keeps the entry a parallel writer inserted first', async () => {
      const { service, prisma } = build();
      prisma.providerQueryFetch.upsert.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(
        service.record('jsearch', 'react', '', ['p1'], NOW),
      ).resolves.toBeUndefined();
    });

    it('propagates other errors', async () => {
      const { service, prisma } = build();
      prisma.providerQueryFetch.upsert.mockRejectedValueOnce(
        new Error('connection lost'),
      );

      await expect(
        service.record('jsearch', 'react', '', ['p1'], NOW),
      ).rejects.toThrow('connection lost');
    });
  });

  describe('countMisses', () => {
    it('subtracts the fresh entries from the distinct (source, query) pairs', async () => {
      const { service, prisma } = build();
      prisma.providerQueryFetch.count.mockResolvedValue(1);

      await expect(
        service.countMisses(
          ['React', ' react ', 'vue', '   '],
          ['jsearch', 'JSearch', 'fixture'],
          'remote=true',
          false,
          NOW,
        ),
      ).resolves.toBe(3);
      expect(prisma.providerQueryFetch.count).toHaveBeenCalledWith({
        where: {
          source: { in: ['jsearch', 'fixture'] },
          query_key: { in: ['react', 'vue'] },
          filter_key: 'remote=true',
          fetched_at: { gt: new Date(NOW.getTime() - QUERY_LOG_TTL_MS) },
        },
      });
    });

    it('counts every pair on refresh without reading the log', async () => {
      const { service, prisma } = build();

      await expect(
        service.countMisses(['react', 'vue'], ['jsearch'], '', true, NOW),
      ).resolves.toBe(2);
      expect(prisma.providerQueryFetch.count).not.toHaveBeenCalled();
    });

    it('is 0 without queries or sources', async () => {
      const { service, prisma } = build();

      await expect(
        service.countMisses([], ['jsearch'], '', false, NOW),
      ).resolves.toBe(0);
      await expect(
        service.countMisses(['react'], [], '', false, NOW),
      ).resolves.toBe(0);
      expect(prisma.providerQueryFetch.count).not.toHaveBeenCalled();
    });
  });

  describe('deleteOlderThan', () => {
    it('deletes entries fetched before the date and returns the count', async () => {
      const { service, prisma } = build();
      prisma.providerQueryFetch.deleteMany.mockResolvedValue({ count: 4 });
      const cutoff = new Date('2026-10-01T00:00:00.000Z');

      await expect(service.deleteOlderThan(cutoff)).resolves.toBe(4);
      expect(prisma.providerQueryFetch.deleteMany).toHaveBeenCalledWith({
        where: { fetched_at: { lt: cutoff } },
      });
    });
  });
});
