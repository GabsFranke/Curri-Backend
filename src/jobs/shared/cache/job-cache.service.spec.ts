import { JobCacheService, REQUIREMENTS_TTL_DAYS } from './job-cache.service';
import { ExtractedRequirements } from '../types/job-requirements.types';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-07T12:00:00Z');

interface Row {
  id: string;
  job_hash: string;
  must_have_skills: string[];
  nice_to_have_skills: string[];
  min_years_experience: number;
  seniority_level: string;
  domain: string;
  role_category: string;
  confidence: number;
  extracted_at: Date;
  model_used: string;
  created_at: Date;
  updated_at: Date;
}

function row(overrides: Partial<Row> = {}): Row {
  return {
    id: 'row-1',
    job_hash: 'hash-1',
    must_have_skills: ['TypeScript'],
    nice_to_have_skills: ['GraphQL'],
    min_years_experience: 3,
    seniority_level: 'mid',
    domain: 'SaaS',
    role_category: 'Engineering',
    confidence: 0.9,
    extracted_at: NOW,
    model_used: 'test-model',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

const requirements: ExtractedRequirements = {
  mustHaveSkills: ['React'],
  niceToHaveSkills: ['Next.js'],
  minYearsExperience: 4,
  seniorityLevel: 'senior',
  domain: 'Healthcare',
  roleCategory: 'Engineering',
  confidence: 0.8,
  extractedAt: NOW,
  modelUsed: 'quality-model',
};

/**
 * In-memory stand-in for `prisma.jobRequirementsCache` with Prisma's upsert
 * semantics: `update` only writes the fields it lists, `create` relies on the
 * schema default for `extracted_at` when the field is omitted.
 */
function makeTable(initial: Row[] = []) {
  const rows = new Map(initial.map((r) => [r.job_hash, r]));
  let nextId = initial.length + 1;

  const table = {
    findUnique: jest.fn(
      async ({ where }: { where: { job_hash: string } }) =>
        rows.get(where.job_hash) ?? null,
    ),
    findMany: jest.fn(
      async ({
        where,
      }: {
        where: { job_hash: { in: string[] }; extracted_at?: { gte: Date } };
      }) =>
        [...rows.values()].filter(
          (r) =>
            where.job_hash.in.includes(r.job_hash) &&
            (!where.extracted_at || r.extracted_at >= where.extracted_at.gte),
        ),
    ),
    upsert: jest.fn(
      async ({
        where,
        update,
        create,
      }: {
        where: { job_hash: string };
        update: Partial<Row>;
        create: Partial<Row>;
      }) => {
        const existing = rows.get(where.job_hash);
        const now = new Date();
        const next: Row = existing
          ? { ...existing, ...update, updated_at: now }
          : ({
              ...row({ id: `row-${nextId++}`, extracted_at: now }),
              created_at: now,
              updated_at: now,
              ...create,
            } as Row);
        rows.set(where.job_hash, next);
        return next;
      },
    ),
    deleteMany: jest.fn(
      async ({ where }: { where: { extracted_at: { lt: Date } } }) => {
        let count = 0;
        for (const [hash, r] of rows) {
          if (r.extracted_at < where.extracted_at.lt) {
            rows.delete(hash);
            count += 1;
          }
        }
        return { count };
      },
    ),
  };

  return { rows, table };
}

function makeLogger() {
  return {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  };
}

function build(initial: Row[] = []) {
  const { rows, table } = makeTable(initial);
  const logger = makeLogger();
  const service = new JobCacheService(
    { jobRequirementsCache: table } as never,
    logger as never,
  );
  return { service, rows, table, logger };
}

describe('JobCacheService', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses a 30-day TTL', () => {
    expect(REQUIREMENTS_TTL_DAYS).toBe(30);
  });

  describe('getByHash', () => {
    it('returns null on a miss', async () => {
      const { service } = build();

      await expect(service.getByHash('unknown')).resolves.toBeNull();
    });

    it('maps a fresh row to the domain shape', async () => {
      const { service } = build([row({ extracted_at: daysAgo(29) })]);

      const cached = await service.getByHash('hash-1');

      expect(cached).toEqual({
        id: 'row-1',
        jobHash: 'hash-1',
        requirements: {
          mustHaveSkills: ['TypeScript'],
          niceToHaveSkills: ['GraphQL'],
          minYearsExperience: 3,
          seniorityLevel: 'mid',
          domain: 'SaaS',
          roleCategory: 'Engineering',
          confidence: 0.9,
          extractedAt: daysAgo(29),
          modelUsed: 'test-model',
        },
        createdAt: NOW,
        updatedAt: NOW,
      });
    });

    it('treats a row older than the TTL as a miss', async () => {
      const { service, logger } = build([
        row({ extracted_at: new Date(daysAgo(30).getTime() - 1) }),
      ]);

      await expect(service.getByHash('hash-1')).resolves.toBeNull();
      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('expired'),
      );
    });

    it('still hits a row exactly at the TTL boundary', async () => {
      const { service } = build([row({ extracted_at: daysAgo(30) })]);

      await expect(service.getByHash('hash-1')).resolves.not.toBeNull();
    });

    it('serves a row of any age when asked (a refresh of content already extracted)', async () => {
      const { service, logger } = build([row({ extracted_at: daysAgo(400) })]);

      await expect(
        service.getByHash('hash-1', { anyAge: true }),
      ).resolves.toMatchObject({ jobHash: 'hash-1' });
      expect(logger.log).not.toHaveBeenCalledWith(
        expect.stringContaining('expired'),
      );
    });

    it('logs and returns null when the lookup fails', async () => {
      const { service, table, logger } = build();
      table.findUnique.mockRejectedValueOnce(new Error('db down'));

      await expect(service.getByHash('hash-1')).resolves.toBeNull();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('db down'),
        expect.anything(),
      );
    });
  });

  describe('set', () => {
    it('makes an expired row fresh again, so it is a hit after set', async () => {
      const { service } = build([row({ extracted_at: daysAgo(45) })]);

      await expect(service.getByHash('hash-1')).resolves.toBeNull();

      await service.set('hash-1', requirements);
      const cached = await service.getByHash('hash-1');

      expect(cached).not.toBeNull();
      expect(cached?.requirements.mustHaveSkills).toEqual(['React']);
      expect(cached?.requirements.extractedAt).toEqual(NOW);
    });

    it('stamps extracted_at in both the update and the create branch', async () => {
      const { service, table } = build();

      await service.set('hash-new', requirements);

      const args = table.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ job_hash: 'hash-new' });
      expect(args.update.extracted_at).toEqual(NOW);
      expect(args.create.extracted_at).toEqual(NOW);
      expect(args.create).toMatchObject({
        job_hash: 'hash-new',
        must_have_skills: ['React'],
        seniority_level: 'senior',
        model_used: 'quality-model',
      });
    });

    it('logs and rethrows when the upsert fails', async () => {
      const { service, table, logger } = build();
      table.upsert.mockRejectedValueOnce(new Error('constraint'));

      await expect(service.set('hash-1', requirements)).rejects.toThrow(
        'constraint',
      );
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('getByHashes', () => {
    it('returns fresh rows keyed by hash, leaving expired and unknown hashes out', async () => {
      const { service, table } = build([
        row({ id: 'r1', job_hash: 'fresh', extracted_at: daysAgo(1) }),
        row({ id: 'r2', job_hash: 'stale', extracted_at: daysAgo(31) }),
      ]);

      const found = await service.getByHashes([
        'fresh',
        'stale',
        'unknown',
        'fresh',
      ]);

      expect([...found.keys()]).toEqual(['fresh']);
      expect(found.get('fresh')?.id).toBe('r1');
      expect(table.findMany).toHaveBeenCalledTimes(1);
      expect(table.findMany).toHaveBeenCalledWith({
        where: {
          job_hash: { in: ['fresh', 'stale', 'unknown'] },
          extracted_at: { gte: daysAgo(30) },
        },
      });
    });

    it('serves expired rows too when asked, with no age condition', async () => {
      const { service, table } = build([
        row({ id: 'r1', job_hash: 'fresh', extracted_at: daysAgo(1) }),
        row({ id: 'r2', job_hash: 'stale', extracted_at: daysAgo(31) }),
      ]);

      const found = await service.getByHashes(['fresh', 'stale'], undefined, {
        anyAge: true,
      });

      expect([...found.keys()].sort()).toEqual(['fresh', 'stale']);
      expect(table.findMany).toHaveBeenCalledWith({
        where: { job_hash: { in: ['fresh', 'stale'] } },
      });
    });

    it('reads through the client it is given', async () => {
      const { service, table } = build();
      const { table: txTable } = makeTable([
        row({ id: 'r1', job_hash: 'fresh', extracted_at: daysAgo(1) }),
      ]);

      const found = await service.getByHashes(['fresh'], {
        jobRequirementsCache: txTable,
      } as never);

      expect(found.get('fresh')?.id).toBe('r1');
      expect(txTable.findMany).toHaveBeenCalledTimes(1);
      expect(table.findMany).not.toHaveBeenCalled();
    });

    it('logs and rethrows a failed lookup through a transaction, which that error aborted', async () => {
      const { service, logger } = build();
      const { table: txTable } = makeTable();
      txTable.findMany.mockRejectedValueOnce(new Error('tx failed'));

      await expect(
        service.getByHashes(['a'], {
          jobRequirementsCache: txTable,
        } as never),
      ).rejects.toThrow('tx failed');
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('tx failed'),
        expect.anything(),
      );
    });

    it('makes no query for an empty input', async () => {
      const { service, table } = build();

      const found = await service.getByHashes(['', '']);

      expect(found.size).toBe(0);
      expect(table.findMany).not.toHaveBeenCalled();
    });

    it('logs and returns an empty map when the lookup fails', async () => {
      const { service, table, logger } = build();
      table.findMany.mockRejectedValueOnce(new Error('db down'));

      const found = await service.getByHashes(['a']);

      expect(found.size).toBe(0);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('db down'),
        expect.anything(),
      );
    });
  });

  describe('cleanExpired', () => {
    /** The service over a client whose raw delete answers `count`. */
    const withRawDelete = (answer: Promise<number>) => {
      const executeRaw = jest.fn().mockReturnValue(answer);
      const logger = makeLogger();
      const service = new JobCacheService(
        { $executeRaw: executeRaw } as never,
        logger as never,
      );
      return { service, executeRaw };
    };

    it('deletes rows older than the TTL that no stored score references, and returns the count', async () => {
      const { service, executeRaw } = withRawDelete(Promise.resolve(2));

      await expect(service.cleanExpired()).resolves.toBe(2);
      const [strings, cutoff] = executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        Date,
      ];
      const sql = strings.join('?').replace(/\s+/g, ' ');
      expect(sql).toContain(
        'DELETE FROM "user_content"."job_requirements_cache" c WHERE c.extracted_at < ?::timestamptz',
      );
      expect(sql).toContain(
        'AND NOT EXISTS ( SELECT 1 FROM "user_content"."user_job_states" s WHERE s.match_content_hash = c.job_hash )',
      );
      expect(cutoff).toEqual(daysAgo(30));
    });

    it('propagates a delete failure to the caller', async () => {
      const { service } = withRawDelete(Promise.reject(new Error('db down')));

      await expect(service.cleanExpired()).rejects.toThrow('db down');
    });
  });
});
