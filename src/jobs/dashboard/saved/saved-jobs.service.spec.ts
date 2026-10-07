import { HttpException } from '@nestjs/common';
import { JobMatchResult, SavedJob } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { ProviderBudgetExceededError } from '../../shared/errors/job-errors';
import { JobSearchService } from '../../shared/services/job-search.service';
import type { JobListing } from '../../types/job.types';
import { MAX_SAVED_JOBS, SavedJobsService } from './saved-jobs.service';

const USER = 'auth0|user-a';

/** Longer than the 500-char list snippet, shorter than the 12000-char cap. */
const FULL_DESCRIPTION = 'Build accessible React interfaces. '.repeat(40);

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'fx-01',
    source: 'fixture',
    title: 'Senior React Engineer',
    company: 'Quillberry Health',
    description: FULL_DESCRIPTION,
    url: 'https://jobs.example.com/fx-01',
    location: 'Remote (US)',
    isRemote: true,
    postedDate: new Date('2026-10-01T12:00:00.000Z'),
    sourceIds: { fixture: 'fx-01' },
    ...overrides,
  };
}

function savedRow(overrides: Partial<SavedJob> = {}): SavedJob {
  return {
    id: 'saved-1',
    auth0_user_id: USER,
    source: 'fixture',
    external_job_id: 'fx-01',
    job_snapshot: {
      id: 'fx-01',
      source: 'fixture',
      title: 'Senior React Engineer',
      company: 'Quillberry Health',
      description: FULL_DESCRIPTION,
      url: 'https://jobs.example.com/fx-01',
      location: 'Remote (US)',
      isRemote: true,
      postedDate: '2026-10-01T12:00:00.000Z',
    },
    saved_at: new Date('2026-10-03T09:00:00.000Z'),
    ...overrides,
  };
}

function matchRow(
  overrides: Partial<JobMatchResult> = {},
): Pick<
  JobMatchResult,
  | 'source'
  | 'external_job_id'
  | 'overall'
  | 'score'
  | 'fit_insight'
  | 'scored_at'
> {
  return {
    source: 'fixture',
    external_job_id: 'fx-01',
    overall: 84,
    score: {
      jobTitle: 'Senior React Engineer',
      company: 'Quillberry Health',
      mustHaveSkills: 90,
      niceToHaveSkills: 70,
      experience: 80,
      domain: 60,
      roleFit: 100,
      matchedMustHaveSkills: ['React'],
      missingMustHaveSkills: [],
      matchedNiceToHaveSkills: [],
      missingNiceToHaveSkills: ['GraphQL'],
    },
    fit_insight: 'Strong React background fits this role.',
    scored_at: new Date('2026-10-02T08:00:00.000Z'),
    ...overrides,
  };
}

function createPrisma() {
  return {
    savedJob: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      upsert: jest
        .fn()
        .mockImplementation(({ create }: { create: Record<string, unknown> }) =>
          Promise.resolve(savedRow(create as Partial<SavedJob>)),
        ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    jobMatchResult: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
}

async function errorOf(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  return { status: http.getStatus(), body: http.getResponse() };
}

describe('SavedJobsService', () => {
  let prisma: ReturnType<typeof createPrisma>;
  let jobSearch: { resolveJobs: jest.Mock };
  let service: SavedJobsService;

  beforeEach(() => {
    prisma = createPrisma();
    jobSearch = {
      resolveJobs: jest
        .fn()
        .mockResolvedValue({ found: [listing()], missing: [] }),
    };
    service = new SavedJobsService(
      prisma as unknown as PrismaService,
      jobSearch as unknown as JobSearchService,
    );
  });

  describe('save', () => {
    it('resolves the ref and stores a snapshot with the full description', async () => {
      const result = await service.save(USER, {
        source: 'fixture',
        jobId: 'fx-01',
      });

      expect(jobSearch.resolveJobs).toHaveBeenCalledWith(
        [{ source: 'fixture', jobId: 'fx-01' }],
        { userId: USER },
      );
      const call = prisma.savedJob.upsert.mock.calls[0][0];
      expect(call.where).toEqual({
        auth0_user_id_source_external_job_id: {
          auth0_user_id: USER,
          source: 'fixture',
          external_job_id: 'fx-01',
        },
      });
      expect(call.create.job_snapshot.description).toBe(FULL_DESCRIPTION);
      expect(call.create.job_snapshot.description.length).toBeGreaterThan(500);
      expect(call.create.job_snapshot).not.toHaveProperty('sourceIds');
      expect(call.create.job_snapshot.postedDate).toBe(
        '2026-10-01T12:00:00.000Z',
      );
      expect(call.update).toEqual({ job_snapshot: call.create.job_snapshot });
      expect(result).toEqual({
        id: 'saved-1',
        source: 'fixture',
        jobId: 'fx-01',
        job: expect.objectContaining({
          id: 'fx-01',
          source: 'fixture',
          description: FULL_DESCRIPTION,
        }),
        savedAt: '2026-10-03T09:00:00.000Z',
        match: null,
      });
    });

    it("stores a merged listing under the listing's own source and id", async () => {
      jobSearch.resolveJobs.mockResolvedValue({
        found: [
          listing({
            id: 'js-abc',
            source: 'jsearch',
            sourceIds: { jsearch: 'js-abc', fixture: 'fx-01' },
          }),
        ],
        missing: [],
      });

      const result = await service.save(USER, {
        source: 'fixture',
        jobId: 'fx-01',
      });

      const call = prisma.savedJob.upsert.mock.calls[0][0];
      expect(call.create).toEqual(
        expect.objectContaining({
          source: 'jsearch',
          external_job_id: 'js-abc',
        }),
      );
      expect(result).toEqual(
        expect.objectContaining({ source: 'jsearch', jobId: 'js-abc' }),
      );
    });

    it('is idempotent: an already saved job is upserted without a limit check', async () => {
      prisma.savedJob.findUnique.mockResolvedValue({ id: 'saved-1' });
      prisma.savedJob.count.mockResolvedValue(MAX_SAVED_JOBS);

      const result = await service.save(USER, {
        source: 'fixture',
        jobId: 'fx-01',
      });

      expect(prisma.savedJob.count).not.toHaveBeenCalled();
      expect(prisma.savedJob.upsert).toHaveBeenCalledTimes(1);
      expect(result.id).toBe('saved-1');
    });

    it('allows the 200th saved job', async () => {
      prisma.savedJob.count.mockResolvedValue(MAX_SAVED_JOBS - 1);

      await service.save(USER, { source: 'fixture', jobId: 'fx-01' });

      expect(prisma.savedJob.upsert).toHaveBeenCalledTimes(1);
    });

    it('rejects the 201st saved job with 409 SAVED_JOBS_LIMIT', async () => {
      prisma.savedJob.count.mockResolvedValue(MAX_SAVED_JOBS);

      const { status, body } = await errorOf(
        service.save(USER, { source: 'fixture', jobId: 'fx-01' }),
      );

      expect(status).toBe(409);
      expect(body).toEqual(
        expect.objectContaining({
          code: 'SAVED_JOBS_LIMIT',
          details: { maxSavedJobs: 200 },
        }),
      );
      expect(prisma.savedJob.upsert).not.toHaveBeenCalled();
    });

    it('returns 429 PROVIDER_BUDGET_EXCEEDED when the provider budget is spent', async () => {
      jobSearch.resolveJobs.mockRejectedValue(
        new ProviderBudgetExceededError(300),
      );

      const { status, body } = await errorOf(
        service.save(USER, { source: 'fixture', jobId: 'fx-01' }),
      );

      expect(status).toBe(429);
      expect(body).toEqual(
        expect.objectContaining({ code: 'PROVIDER_BUDGET_EXCEEDED' }),
      );
      expect(prisma.savedJob.upsert).not.toHaveBeenCalled();
    });

    it('returns 404 JOB_NOT_FOUND when the ref cannot be resolved', async () => {
      jobSearch.resolveJobs.mockResolvedValue({
        found: [],
        missing: [{ source: 'fixture', jobId: 'nope' }],
      });

      const { status, body } = await errorOf(
        service.save(USER, { source: 'fixture', jobId: 'nope' }),
      );

      expect(status).toBe(404);
      expect(body).toEqual(expect.objectContaining({ code: 'JOB_NOT_FOUND' }));
      expect(prisma.savedJob.findUnique).not.toHaveBeenCalled();
      expect(prisma.savedJob.upsert).not.toHaveBeenCalled();
    });

    it("returns the user's stored match score for the saved job", async () => {
      prisma.jobMatchResult.findUnique.mockResolvedValue(matchRow());

      const result = await service.save(USER, {
        source: 'fixture',
        jobId: 'fx-01',
      });

      expect(prisma.jobMatchResult.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id_source_external_job_id: {
              auth0_user_id: USER,
              source: 'fixture',
              external_job_id: 'fx-01',
            },
          },
        }),
      );
      expect(result.match).toEqual(
        expect.objectContaining({
          jobId: 'fx-01',
          source: 'fixture',
          overall: 84,
          tier: 'strong',
          scoredAt: '2026-10-02T08:00:00.000Z',
        }),
      );
    });
  });

  describe('list', () => {
    it('returns saved jobs newest first with matches joined by source and id', async () => {
      prisma.savedJob.findMany.mockResolvedValue([
        savedRow(),
        savedRow({
          id: 'saved-2',
          source: 'jsearch',
          external_job_id: 'fx-01',
          saved_at: new Date('2026-10-02T09:00:00.000Z'),
        }),
      ]);
      prisma.jobMatchResult.findMany.mockResolvedValue([matchRow()]);

      const result = await service.list(USER);

      expect(prisma.savedJob.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        orderBy: { saved_at: 'desc' },
      });
      expect(prisma.jobMatchResult.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            external_job_id: { in: ['fx-01'] },
          },
        }),
      );
      expect(result.map((saved) => saved.id)).toEqual(['saved-1', 'saved-2']);
      expect(result[0].match).toEqual(
        expect.objectContaining({ overall: 84, source: 'fixture' }),
      );
      // Same external id under another source is a different job.
      expect(result[1].match).toBeNull();
      expect(result[1].job).toEqual(
        expect.objectContaining({ id: 'fx-01', source: 'jsearch' }),
      );
    });

    it('skips the match lookup when nothing is saved', async () => {
      await expect(service.list(USER)).resolves.toEqual([]);

      expect(prisma.jobMatchResult.findMany).not.toHaveBeenCalled();
    });

    it('maps a malformed snapshot to a listing keyed by the row', async () => {
      prisma.savedJob.findMany.mockResolvedValue([
        savedRow({ job_snapshot: 'not an object' }),
      ]);

      const [saved] = await service.list(USER);

      expect(saved.job).toEqual(
        expect.objectContaining({
          id: 'fx-01',
          source: 'fixture',
          title: '',
          description: '',
          postedDate: '',
        }),
      );
    });
  });

  describe('unsave', () => {
    it('deletes by the ref without a provider call', async () => {
      jobSearch.resolveJobs.mockResolvedValue({
        found: [],
        missing: [{ source: 'fixture', jobId: 'fx-01' }],
      });

      await service.unsave(USER, { source: 'fixture', jobId: 'fx-01' });

      expect(jobSearch.resolveJobs).toHaveBeenCalledWith(
        [{ source: 'fixture', jobId: 'fx-01' }],
        { allowProviderFetch: false },
      );
      expect(prisma.savedJob.deleteMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          OR: [{ source: 'fixture', external_job_id: 'fx-01' }],
        },
      });
    });

    it('also deletes rows stored under the cached merged listing pairs', async () => {
      jobSearch.resolveJobs.mockResolvedValue({
        found: [
          listing({
            id: 'js-abc',
            source: 'jsearch',
            sourceIds: { jsearch: 'js-abc', fixture: 'fx-01', other: 'o-9' },
          }),
        ],
        missing: [],
      });

      await service.unsave(USER, { source: 'fixture', jobId: 'fx-01' });

      expect(prisma.savedJob.deleteMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          OR: [
            { source: 'fixture', external_job_id: 'fx-01' },
            { source: 'jsearch', external_job_id: 'js-abc' },
            { source: 'other', external_job_id: 'o-9' },
          ],
        },
      });
    });

    it('is idempotent when nothing was saved', async () => {
      prisma.savedJob.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        service.unsave(USER, { source: 'fixture', jobId: 'fx-01' }),
      ).resolves.toBeUndefined();
    });
  });
});
