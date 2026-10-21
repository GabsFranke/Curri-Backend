import { jobContentHash } from '../jobs/shared/postings/content-hash.util';
import {
  CV_FACET_BACKFILL_BATCH_SIZE,
  CV_FACET_BACKFILL_LOCK_KEY,
  CvFacetBackfillService,
} from './cv-facet-backfill.service';

interface Row {
  id: string;
  job_title: string;
}

function rows(count: number, from = 0): Row[] {
  return Array.from({ length: count }, (_v, i) => ({
    id: `cv-${String(from + i).padStart(4, '0')}`,
    job_title: 'Backend Engineer',
  }));
}

/** The service over a mocked client; the lock's transaction gets `locked`. */
function build(locked = true) {
  const tx = { $queryRaw: jest.fn().mockResolvedValue([{ locked }]) };
  const prisma = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
    jobRequirementsCache: { findMany: jest.fn() },
  };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new CvFacetBackfillService(prisma as never, logger as never);
  return { service, prisma, tx, logger };
}

/** The SQL text and bound values of one mocked raw call. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [query] = call as [{ text: string; values: unknown[] }];
  return { text: query.text, values: query.values };
}

/** The values bound (as JSON) to one `$executeRaw` call. */
function boundOf(call: unknown[]): Array<Record<string, unknown>> {
  const [, json] = call as [TemplateStringsArray, string];
  return JSON.parse(json) as Array<Record<string, unknown>>;
}

/** The SQL text of one tagged-template raw call. */
function textOf(call: unknown[]): string {
  return (call[0] as string[]).join('?').replace(/\s+/g, ' ');
}

describe('CvFacetBackfillService', () => {
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    env = { ...process.env };
  });

  afterEach(() => {
    process.env = env;
  });

  describe('onApplicationBootstrap', () => {
    it('does nothing under NODE_ENV=test', () => {
      process.env.NODE_ENV = 'test';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('does nothing when CV_FACET_BACKFILL_DISABLED=true', () => {
      process.env.NODE_ENV = 'production';
      process.env.CV_FACET_BACKFILL_DISABLED = 'true';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('starts both passes without waiting for them', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.CV_FACET_BACKFILL_DISABLED;
      const { service, prisma, logger } = build();
      let release: (value: Row[]) => void = () => undefined;
      prisma.$queryRaw.mockReturnValue(
        new Promise<Row[]>((resolve) => {
          release = resolve;
        }),
      );

      expect(service.onApplicationBootstrap()).toBeUndefined();
      await new Promise((resolve) => setImmediate(resolve));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(logger.log).not.toHaveBeenCalled();

      release([]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(logger.log).toHaveBeenCalledWith(
        'CV seniority backfill: classified 0 CV(s)',
      );
      expect(logger.log).toHaveBeenCalledWith(
        'CV role backfill: wrote 0 CV(s)',
      );
    });
  });

  describe('backfill', () => {
    it('runs both passes while it holds the advisory lock, outside its transaction', async () => {
      const { service, prisma, tx } = build();
      prisma.$queryRaw.mockResolvedValue([]);

      await service.backfill();

      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        maxWait: 10_000,
        timeout: 10 * 60 * 1000,
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(textOf(tx.$queryRaw.mock.calls[0])).toContain(
        'SELECT pg_try_advisory_xact_lock(?::bigint) AS locked',
      );
      expect(tx.$queryRaw.mock.calls[0][1]).toBe(CV_FACET_BACKFILL_LOCK_KEY);
      // The seniority candidates, then the role candidates.
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('skips both passes when another instance holds the lock', async () => {
      const { service, prisma, logger } = build(false);

      await service.backfill();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(logger.log).toHaveBeenCalledWith(
        'CV facet backfill: skipped, another instance is running it',
      );
    });

    it('logs a failure of the lock instead of throwing', async () => {
      const { service, prisma, logger } = build();
      prisma.$transaction.mockRejectedValueOnce(new Error('pool timeout'));

      await expect(service.backfill()).resolves.toBeUndefined();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        'CV facet backfill lock failed: pool timeout',
        expect.any(String),
      );
    });

    it('warns, logging no failure, when the lock expired while both passes ran', async () => {
      const { service, prisma, tx, logger } = build();
      prisma.$queryRaw.mockResolvedValue([]);
      const expired = new Error(
        'Transaction already closed: A commit cannot be executed on an expired transaction.',
      );
      prisma.$transaction.mockImplementationOnce(
        async (run: (client: typeof tx) => Promise<unknown>) => {
          await run(tx);
          throw expired;
        },
      );

      await expect(service.backfill()).resolves.toBeUndefined();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        `CV facet backfill: both passes ran, but the lock's transaction ended before them (${expired.message})`,
      );
    });
  });

  describe('backfillSeniority', () => {
    it('classifies unclassified CVs in batches of 500, paged by id, until a short batch', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(CV_FACET_BACKFILL_BATCH_SIZE))
        .mockResolvedValueOnce(rows(3, CV_FACET_BACKFILL_BATCH_SIZE));
      prisma.$executeRaw
        .mockResolvedValueOnce(CV_FACET_BACKFILL_BATCH_SIZE)
        .mockResolvedValueOnce(3);

      await expect(service.backfillSeniority()).resolves.toBe(503);

      const [first, second] = prisma.$queryRaw.mock.calls.map(sqlOf);
      expect(first.values).toEqual(['', CV_FACET_BACKFILL_BATCH_SIZE]);
      expect(second.values).toEqual(['cv-0499', CV_FACET_BACKFILL_BATCH_SIZE]);
      expect(first.text.replace(/\s+/g, ' ')).toContain(
        "WHERE seniority IS NULL AND job_title ~ '[^[:space:]]' AND id > $1 ORDER BY id LIMIT $2",
      );
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(logger.log).toHaveBeenCalledWith(
        'CV seniority backfill: classified 503 CV(s)',
      );
    });

    it('binds the seniority of each title, and none for a title the classifier reads as blank', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce([
        { id: 'a', job_title: 'Senior Data Engineer' },
        { id: 'b', job_title: 'Junior Developer' },
        { id: 'c', job_title: ' ' },
        { id: 'd', job_title: 'Product Designer' },
      ]);
      prisma.$executeRaw.mockResolvedValueOnce(3);

      await service.backfillSeniority();

      expect(boundOf(prisma.$executeRaw.mock.calls[0])).toEqual([
        { id: 'a', job_title: 'Senior Data Engineer', seniority: 'senior' },
        { id: 'b', job_title: 'Junior Developer', seniority: 'entry' },
        { id: 'd', job_title: 'Product Designer', seniority: 'mid' },
      ]);
    });

    it('writes only CVs still unclassified with the same title, and not updated_at', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce(rows(1));
      prisma.$executeRaw.mockResolvedValueOnce(1);

      await service.backfillSeniority();

      const sql = textOf(prisma.$executeRaw.mock.calls[0]);
      expect(sql).toContain('SET seniority = d.seniority');
      expect(sql).toContain(
        'AND c.seniority IS NULL AND c.job_title = d.job_title',
      );
      expect(sql).not.toContain('updated_at');
    });

    it('makes no update when nothing is unclassified, or nothing classifiable', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'a', job_title: '　' }]);

      await expect(service.backfillSeniority()).resolves.toBe(0);
      await expect(service.backfillSeniority()).resolves.toBe(0);

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('logs a failure instead of throwing', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(CV_FACET_BACKFILL_BATCH_SIZE))
        .mockRejectedValueOnce(new Error('connection lost'));
      prisma.$executeRaw.mockResolvedValueOnce(CV_FACET_BACKFILL_BATCH_SIZE);

      await expect(service.backfillSeniority()).resolves.toBeNull();

      expect(logger.error).toHaveBeenCalledWith(
        'CV seniority backfill failed after 500 CV(s): connection lost',
        expect.any(String),
      );
      expect(logger.log).not.toHaveBeenCalled();
    });
  });

  describe('backfillRoles', () => {
    const OLD = new Date('2026-01-01T00:00:00Z');
    const NEW = new Date('2026-03-01T00:00:00Z');

    const state = (
      id: string,
      cvId: string,
      updatedAt: Date,
      posting: { title: string; company: string; content_hash: string },
      customDescription: string | null = null,
    ) => ({
      id,
      cv_id: cvId,
      updated_at: updatedAt,
      custom_description: customDescription,
      ...posting,
    });

    it('takes the state whose posting the CV holds, before a newer one, and writes its normalized role', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            id: 'cv-1',
            job_title: 'Senior Frontend Engineer',
            company_name: 'Acme',
          },
        ])
        .mockResolvedValueOnce([
          state('s-new', 'cv-1', NEW, {
            title: 'Data Engineer',
            company: 'Globex',
            content_hash: 'hash-new',
          }),
          // What the tailor wrote, title cleaned: this state wins.
          state('s-old', 'cv-1', OLD, {
            title: '  Senior   Frontend Engineer ',
            company: 'Acme',
            content_hash: 'hash-old',
          }),
        ]);
      prisma.jobRequirementsCache.findMany.mockResolvedValueOnce([
        { job_hash: 'hash-old', role_category: 'Front-end' },
      ]);
      prisma.$executeRaw.mockResolvedValueOnce(1);

      await expect(service.backfillRoles()).resolves.toBe(1);

      expect(prisma.jobRequirementsCache.findMany).toHaveBeenCalledWith({
        where: { job_hash: { in: ['hash-old'] } },
        select: { job_hash: true, role_category: true },
      });
      expect(boundOf(prisma.$executeRaw.mock.calls[0])).toEqual([
        {
          id: 'cv-1',
          job_title: 'Senior Frontend Engineer',
          company_name: 'Acme',
          role_category: 'frontend',
        },
      ]);
      const sql = textOf(prisma.$executeRaw.mock.calls[0]);
      expect(sql).toContain(
        'AND c.role_category IS NULL AND c.job_title IS NOT DISTINCT FROM d.job_title AND c.company_name IS NOT DISTINCT FROM d.company_name',
      );
      expect(sql).not.toContain('updated_at');
      expect(logger.log).toHaveBeenCalledWith(
        'CV role backfill: wrote 1 CV(s)',
      );
    });

    it('takes the latest touched state when none matches, then the lowest id', async () => {
      const { service, prisma } = build();
      const posting = (hash: string) => ({
        title: 'Other',
        company: 'Other',
        content_hash: hash,
      });
      prisma.$queryRaw
        .mockResolvedValueOnce([
          { id: 'cv-1', job_title: 'Edited', company_name: null },
          { id: 'cv-2', job_title: null, company_name: null },
        ])
        .mockResolvedValueOnce([
          state('s-1', 'cv-1', OLD, posting('h-old')),
          state('s-2', 'cv-1', NEW, posting('h-new')),
          state('s-4', 'cv-2', NEW, posting('h-4')),
          state('s-3', 'cv-2', NEW, posting('h-3')),
        ]);
      prisma.jobRequirementsCache.findMany.mockResolvedValueOnce([]);

      await service.backfillRoles();

      expect(prisma.jobRequirementsCache.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { job_hash: { in: ['h-new', 'h-3'] } },
        }),
      );
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('keys a pasted description by its content hash', async () => {
      const { service, prisma } = build();
      const pasted = 'The full description the user pasted.';
      const posting = {
        title: 'iOS Engineer',
        company: 'Acme',
        content_hash: 'posting-hash',
      };
      prisma.$queryRaw
        .mockResolvedValueOnce([
          { id: 'cv-1', job_title: 'iOS Engineer', company_name: 'Acme' },
        ])
        .mockResolvedValueOnce([state('s-1', 'cv-1', OLD, posting, pasted)]);
      const hash = jobContentHash({
        title: posting.title,
        company: posting.company,
        description: pasted,
      });
      prisma.jobRequirementsCache.findMany.mockResolvedValueOnce([
        { job_hash: hash, role_category: 'mobile' },
      ]);
      prisma.$executeRaw.mockResolvedValueOnce(1);

      await service.backfillRoles();

      expect(prisma.jobRequirementsCache.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { job_hash: { in: [hash] } } }),
      );
      expect(boundOf(prisma.$executeRaw.mock.calls[0])).toEqual([
        expect.objectContaining({ id: 'cv-1', role_category: 'mobile' }),
      ]);
    });

    it('writes nothing for an extraction that names no role', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce([
          { id: 'cv-1', job_title: 'Engineer', company_name: 'Acme' },
        ])
        .mockResolvedValueOnce([
          state('s-1', 'cv-1', OLD, {
            title: 'Engineer',
            company: 'Acme',
            content_hash: 'h',
          }),
        ]);
      prisma.jobRequirementsCache.findMany.mockResolvedValueOnce([
        { job_hash: 'h', role_category: 'Engineering' },
      ]);

      await expect(service.backfillRoles()).resolves.toBe(0);

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('pages the candidates by id and reads their states of the same user', async () => {
      const { service, prisma } = build();
      const candidates = Array.from(
        { length: CV_FACET_BACKFILL_BATCH_SIZE },
        (_v, i) => ({
          id: `cv-${String(i).padStart(4, '0')}`,
          job_title: null,
          company_name: null,
        }),
      );
      prisma.$queryRaw
        .mockResolvedValueOnce(candidates)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      prisma.jobRequirementsCache.findMany.mockResolvedValue([]);

      await expect(service.backfillRoles()).resolves.toBe(0);

      const [first, states, second] = prisma.$queryRaw.mock.calls;
      expect(sqlOf(first).values).toEqual(['', CV_FACET_BACKFILL_BATCH_SIZE]);
      expect(sqlOf(first).text.replace(/\s+/g, ' ')).toContain(
        'WHERE s.tailored_cv_id = c.id AND s.auth0_user_id = c.auth0_user_id',
      );
      expect(textOf(states)).toContain(
        'ON c.id = s.tailored_cv_id AND c.auth0_user_id = s.auth0_user_id',
      );
      expect(sqlOf(second).values).toEqual([
        'cv-0499',
        CV_FACET_BACKFILL_BATCH_SIZE,
      ]);
    });

    it('logs a failure instead of throwing', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.backfillRoles()).resolves.toBeNull();

      expect(logger.error).toHaveBeenCalledWith(
        'CV role backfill failed after 0 CV(s): connection lost',
        expect.any(String),
      );
    });
  });
});
