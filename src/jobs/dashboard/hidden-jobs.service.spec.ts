import { HttpException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { HiddenJobsService, MAX_HIDDEN_JOBS } from './hidden-jobs.service';

const USER = 'auth0|user-1';

function createPrisma() {
  return {
    hiddenJob: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

describe('HiddenJobsService', () => {
  let prisma: ReturnType<typeof createPrisma>;
  let service: HiddenJobsService;

  beforeEach(() => {
    prisma = createPrisma();
    service = new HiddenJobsService(prisma as unknown as PrismaService);
  });

  describe('hide', () => {
    it('upserts the hidden job', async () => {
      await service.hide(USER, 'jsearch', 'job-1');

      expect(prisma.hiddenJob.upsert).toHaveBeenCalledWith({
        where: {
          auth0_user_id_source_external_job_id: {
            auth0_user_id: USER,
            source: 'jsearch',
            external_job_id: 'job-1',
          },
        },
        create: {
          auth0_user_id: USER,
          source: 'jsearch',
          external_job_id: 'job-1',
        },
        update: {},
      });
    });

    it('allows hiding the 2000th job', async () => {
      prisma.hiddenJob.count.mockResolvedValue(MAX_HIDDEN_JOBS - 1);

      await service.hide(USER, 'jsearch', 'job-2000');

      expect(prisma.hiddenJob.upsert).toHaveBeenCalledTimes(1);
    });

    it('rejects hiding a 2001st job with 409 HIDDEN_JOBS_LIMIT', async () => {
      prisma.hiddenJob.count.mockResolvedValue(MAX_HIDDEN_JOBS);

      const error: unknown = await service
        .hide(USER, 'jsearch', 'job-2001')
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(409);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'HIDDEN_JOBS_LIMIT',
        details: { maxHiddenJobs: 2000 },
      });
      expect(prisma.hiddenJob.count).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
      });
      expect(prisma.hiddenJob.upsert).not.toHaveBeenCalled();
    });

    it('stays idempotent at the limit: re-hiding an already hidden job is fine', async () => {
      prisma.hiddenJob.findUnique.mockResolvedValue({ id: 'hidden-1' });
      prisma.hiddenJob.count.mockResolvedValue(MAX_HIDDEN_JOBS);

      await service.hide(USER, 'jsearch', 'job-1');

      expect(prisma.hiddenJob.count).not.toHaveBeenCalled();
      expect(prisma.hiddenJob.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('unhide', () => {
    it('deletes the row, idempotently', async () => {
      prisma.hiddenJob.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        service.unhide(USER, 'jsearch', 'job-1'),
      ).resolves.toBeUndefined();
      expect(prisma.hiddenJob.deleteMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          source: 'jsearch',
          external_job_id: 'job-1',
        },
      });
    });
  });
});
