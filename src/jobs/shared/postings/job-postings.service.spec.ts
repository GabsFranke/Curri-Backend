import { JobPosting, Prisma } from '@prisma/client';
import type { JobListing } from '../../types/job.types';
import { jobContentHash } from '../extraction/requirement-extractor.service';
import { JobPostingsService, isUniqueViolation } from './job-postings.service';

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'ext-1',
    source: 'jsearch',
    title: 'Senior React Engineer',
    company: 'Quillberry Health',
    description: 'Build accessible interfaces.',
    url: 'https://jobs.example.com/1',
    location: 'Berlin, Germany',
    postedDate: new Date('2026-10-01T12:00:00.000Z'),
    ...overrides,
  };
}

function row(overrides: Partial<JobPosting> = {}): JobPosting {
  const at = new Date('2026-10-02T00:00:00.000Z');
  return {
    id: 'posting-1',
    source: 'jsearch',
    external_id: 'ext-1',
    title: 'Senior React Engineer',
    company: 'Quillberry Health',
    description: 'Build accessible interfaces.',
    description_complete: true,
    url: 'https://jobs.example.com/1',
    location: 'Berlin, Germany',
    is_remote: false,
    employment_type: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_min_usd: null,
    salary_max_usd: null,
    salary_period: null,
    posted_at: null,
    seniority: 'senior',
    min_years_experience: null,
    country: null,
    location_restrictions: [],
    timezone_restrictions: [],
    remote_scope: null,
    expires_at: null,
    content_hash: 'hash',
    search_words: [],
    first_seen_at: at,
    last_seen_at: at,
    created_at: at,
    updated_at: at,
    ...overrides,
  };
}

function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

type UpsertArgs = {
  where: { source_external_id: { source: string; external_id: string } };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
};

function build() {
  const prisma = {
    jobPosting: {
      // Returns its arguments, so a test can read what each write asked for.
      upsert: jest.fn((args: UpsertArgs) => args),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const logger = {
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  };
  // USD only: other currencies have no rate here.
  const rates = {
    toUsd: (amount: number | null, currency: string | null) =>
      currency === 'USD' ? amount : null,
  };
  const service = new JobPostingsService(
    prisma as never,
    logger as never,
    rates as never,
  );

  /** Makes the transaction resolve to one stored row per upsert. */
  const storeEachUpsert = () =>
    prisma.$transaction.mockImplementation(async (writes: UpsertArgs[]) =>
      writes.map((write, index) =>
        row({
          id: `posting-${write.where.source_external_id.external_id}-${index}`,
          source: write.where.source_external_id.source,
          external_id: write.where.source_external_id.external_id,
        }),
      ),
    );

  return { service, prisma, logger, storeEachUpsert };
}

describe('JobPostingsService', () => {
  describe('upsertListings', () => {
    it('upserts every listing in one transaction keyed by (source, external_id)', async () => {
      const { service, prisma, storeEachUpsert } = build();
      storeEachUpsert();
      const seenAt = new Date('2026-10-08T09:00:00.000Z');

      await service.upsertListings(
        [
          listing({
            source: ' JSearch ',
            url: 'javascript:alert(1)',
            location: 'Remote (US)',
            employmentType: 'FULLTIME',
            salaryMin: 99_999.5,
            salaryMax: 120_000.4,
            salaryCurrency: 'USD',
            description: 'x'.repeat(12_500),
          }),
        ],
        seenAt,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [args] = prisma.jobPosting.upsert.mock.calls[0];
      const stored = {
        source: 'jsearch',
        external_id: 'ext-1',
        title: 'Senior React Engineer',
        company: 'Quillberry Health',
        description: 'x'.repeat(12_000),
        description_complete: true,
        url: '',
        location: 'Remote (US)',
        is_remote: true,
        employment_type: 'FULLTIME',
        salary_min: 100_000,
        salary_max: 120_000,
        salary_currency: 'USD',
        salary_min_usd: 100_000,
        salary_max_usd: 120_000,
        salary_period: null,
        posted_at: new Date('2026-10-01T12:00:00.000Z'),
        seniority: 'senior',
        min_years_experience: null,
        country: null,
        location_restrictions: [],
        timezone_restrictions: [],
        remote_scope: 'unknown',
        expires_at: null,
        content_hash: jobContentHash({
          title: 'Senior React Engineer',
          company: 'Quillberry Health',
          description: 'x'.repeat(12_000),
        }),
        search_words: [
          'senior',
          'react',
          'seniorreact',
          'engineer',
          'reactengineer',
        ],
        last_seen_at: seenAt,
      };
      expect(args).toEqual({
        where: {
          source_external_id: { source: 'jsearch', external_id: 'ext-1' },
        },
        create: stored,
        update: {
          ...stored,
          source: undefined,
          external_id: undefined,
        },
      });
      // first_seen_at keeps its column default on create and is never updated.
      expect(args.update).not.toHaveProperty('source');
      expect(args.update).not.toHaveProperty('first_seen_at');
      expect(args.create).not.toHaveProperty('first_seen_at');
    });

    it('stores missing optional fields as null', async () => {
      const { service, prisma, storeEachUpsert } = build();
      storeEachUpsert();

      await service.upsertListings([
        listing({
          postedDate: new Date('not a date'),
          salaryMin: Number.NaN,
          salaryMax: 5_000_000_000,
          employmentType: '',
        }),
      ]);

      expect(prisma.jobPosting.upsert.mock.calls[0][0].create).toMatchObject({
        posted_at: null,
        salary_min: null,
        salary_max: null,
        employment_type: null,
        salary_currency: null,
        salary_min_usd: null,
        salary_max_usd: null,
      });
    });

    it('leaves the USD columns out when the salary cannot be converted yet', async () => {
      const { service, prisma, storeEachUpsert } = build();
      storeEachUpsert();

      // The stub has no EUR rate (rates not loaded, or an unknown currency).
      await service.upsertListings([
        listing({ salaryMin: 90_000, salaryCurrency: 'EUR' }),
      ]);

      const [args] = prisma.jobPosting.upsert.mock.calls[0];
      expect(args.create.salary_min_usd).toBeUndefined();
      expect(args.update.salary_min_usd).toBeUndefined();
      expect(args.update.salary_max_usd).toBeNull();
    });

    it('skips listings without a source or id and collapses repeats', async () => {
      const { service, prisma, storeEachUpsert } = build();
      storeEachUpsert();

      const rows = await service.upsertListings([
        listing({ id: 'a' }),
        listing({ id: '' }),
        listing({ id: 'b', source: '  ' }),
        null as unknown as JobListing,
        listing({ id: 'a', title: 'Later copy' }),
      ]);

      expect(prisma.jobPosting.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.jobPosting.upsert.mock.calls[0][0].create).toMatchObject({
        external_id: 'a',
        title: 'Senior React Engineer',
      });
      expect(rows.map((stored) => stored.external_id)).toEqual(['a']);
    });

    it('writes in key order and returns the rows in input order', async () => {
      const { service, prisma, storeEachUpsert } = build();
      storeEachUpsert();

      const rows = await service.upsertListings([
        listing({ id: 'zeta' }),
        listing({ id: 'alpha' }),
        listing({ id: 'mid', source: 'fixture' }),
      ]);

      expect(
        prisma.jobPosting.upsert.mock.calls.map(
          ([args]) =>
            `${args.where.source_external_id.source}:${args.where.source_external_id.external_id}`,
        ),
      ).toEqual(['fixture:mid', 'jsearch:alpha', 'jsearch:zeta']);
      expect(rows.map((stored) => stored.external_id)).toEqual([
        'zeta',
        'alpha',
        'mid',
      ]);
    });

    it('makes no transaction for an empty input', async () => {
      const { service, prisma } = build();

      await expect(service.upsertListings([])).resolves.toEqual([]);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('runs the transaction once more after a unique violation from a parallel insert', async () => {
      const { service, prisma, logger, storeEachUpsert } = build();
      storeEachUpsert();
      prisma.$transaction.mockRejectedValueOnce(uniqueViolation());

      const rows = await service.upsertListings([listing({ id: 'a' })]);

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(rows.map((stored) => stored.external_id)).toEqual(['a']);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('retrying'),
      );
    });

    it('retries only once', async () => {
      const { service, prisma } = build();
      prisma.$transaction
        .mockRejectedValueOnce(uniqueViolation())
        .mockRejectedValueOnce(uniqueViolation());

      await expect(
        service.upsertListings([listing({ id: 'a' })]),
      ).rejects.toMatchObject({ code: 'P2002' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('does not retry other errors', async () => {
      const { service, prisma } = build();
      prisma.$transaction.mockRejectedValueOnce(new Error('connection lost'));

      await expect(
        service.upsertListings([listing({ id: 'a' })]),
      ).rejects.toThrow('connection lost');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('findByIds', () => {
    it('returns the rows in input order, once each, skipping unknown ids', async () => {
      const { service, prisma } = build();
      prisma.jobPosting.findMany.mockResolvedValue([
        row({ id: 'p2' }),
        row({ id: 'p1' }),
      ]);

      const rows = await service.findByIds(['p1', 'missing', 'p2', 'p1']);

      expect(prisma.jobPosting.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['p1', 'missing', 'p2'] } },
      });
      expect(rows.map((stored) => stored.id)).toEqual(['p1', 'p2']);
    });

    it('makes no query for no ids', async () => {
      const { service, prisma } = build();

      await expect(service.findByIds([])).resolves.toEqual([]);
      expect(prisma.jobPosting.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findBySourceExternalId', () => {
    it('looks the posting up by its normalized source and external id', async () => {
      const { service, prisma } = build();
      const stored = row();
      prisma.jobPosting.findUnique.mockResolvedValue(stored);

      await expect(
        service.findBySourceExternalId(' JSearch', 'ext-1'),
      ).resolves.toBe(stored);
      expect(prisma.jobPosting.findUnique).toHaveBeenCalledWith({
        where: {
          source_external_id: { source: 'jsearch', external_id: 'ext-1' },
        },
      });
    });
  });

  describe('deleteUnusedSeenBefore', () => {
    it('deletes postings not seen since the date that no board lists and no feed holds, leaving closed board postings to the prune', async () => {
      const { service, prisma } = build();
      prisma.jobPosting.deleteMany.mockResolvedValue({ count: 3 });
      const date = new Date('2026-07-10T03:15:00.000Z');

      await expect(service.deleteUnusedSeenBefore(date)).resolves.toBe(3);
      expect(prisma.jobPosting.deleteMany).toHaveBeenCalledWith({
        where: {
          OR: [
            {
              NOT: [
                {
                  OR: [
                    { last_seen_at: { gte: date } },
                    {
                      board_listings: {
                        some: { board: { last_read_at: { gte: date } } },
                      },
                    },
                  ],
                },
                {
                  source: {
                    in: ['greenhouse', 'lever', 'ashby', 'smartrecruiters'],
                  },
                  expires_at: { not: null },
                },
              ],
            },
            {
              source: 'manual',
              applications: { none: {} },
              last_seen_at: { lt: expect.any(Date) },
            },
          ],
          board_listings: { none: {} },
          user_states: { none: {} },
        },
      });
    });

    it('deletes a pasted posting no feed holds once it was last seen over an hour ago, unless an application links to it', async () => {
      jest.useFakeTimers({ now: new Date('2026-07-10T03:15:00.000Z') });
      try {
        const { service, prisma } = build();
        prisma.jobPosting.deleteMany.mockResolvedValue({ count: 1 });

        await service.deleteUnusedSeenBefore(new Date('2026-07-10T03:15:00Z'));

        const [{ where }] = prisma.jobPosting.deleteMany.mock.calls[0] as [
          { where: { OR: unknown[]; user_states: unknown } },
        ];
        // A paste seen a minute ago may still be waiting for its state row.
        expect(where.OR).toContainEqual({
          source: 'manual',
          applications: { none: {} },
          last_seen_at: { lt: new Date('2026-07-10T02:15:00.000Z') },
        });
        expect(where.user_states).toEqual({ none: {} });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('postingToListing', () => {
    it('maps a stored row to a domain listing', () => {
      const { service } = build();

      expect(service.postingToListing(row({ is_remote: true }))).toMatchObject({
        id: 'ext-1',
        source: 'jsearch',
        isRemote: true,
      });
    });
  });

  describe('isUniqueViolation', () => {
    it('is true only for Prisma P2002 errors', () => {
      expect(isUniqueViolation(uniqueViolation())).toBe(true);
      expect(
        isUniqueViolation(
          new Prisma.PrismaClientKnownRequestError('not found', {
            code: 'P2025',
            clientVersion: 'test',
          }),
        ),
      ).toBe(false);
      expect(isUniqueViolation({ code: 'P2002' })).toBe(false);
    });
  });
});
