import { PrismaService } from '../../database/prisma.service';
import { JobMatchScore } from '../shared/matching/matching.types';
import { JobMatchResultsService } from './job-match-results.service';

const USER = 'auth0|user-1';

function score(jobId: string, overall: number): JobMatchScore {
  return {
    jobId,
    source: 'fixture',
    jobTitle: `Engineer ${jobId}`,
    company: 'Quillberry',
    overall,
    mustHaveSkills: 80,
    niceToHaveSkills: 60,
    experience: 100,
    domain: 50,
    roleFit: 70,
    matchedMustHaveSkills: ['TypeScript'],
    missingMustHaveSkills: ['GraphQL'],
    matchedNiceToHaveSkills: [],
    missingNiceToHaveSkills: ['Rust'],
    fitInsight: 'You match most of the required skills.',
  };
}

describe('JobMatchResultsService', () => {
  let prisma: {
    jobMatchResult: { upsert: jest.Mock; findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let service: JobMatchResultsService;

  beforeEach(() => {
    prisma = {
      jobMatchResult: {
        upsert: jest.fn((args: unknown) => args),
        findMany: jest.fn(),
      },
      $transaction: jest.fn(async (operations: unknown[]) => operations),
    };
    service = new JobMatchResultsService(prisma as unknown as PrismaService);
  });

  describe('upsertMany', () => {
    it('upserts every match in one transaction, keyed by user and job', async () => {
      const scoredAt = new Date('2026-10-07T12:00:00.000Z');

      await service.upsertMany(
        USER,
        [score('fx-1', 81.6), score('fx-2', 40)],
        new Map([
          ['fixture:fx-1', 'hash-1'],
          ['fixture:fx-2', 'hash-2'],
        ]),
        scoredAt,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.jobMatchResult.upsert).toHaveBeenCalledTimes(2);
      const first = prisma.jobMatchResult.upsert.mock.calls[0][0];
      expect(first.where).toEqual({
        auth0_user_id_source_external_job_id: {
          auth0_user_id: USER,
          source: 'fixture',
          external_job_id: 'fx-1',
        },
      });
      expect(first.update).toEqual({
        job_hash: 'hash-1',
        overall: 82,
        score: expect.objectContaining({
          jobId: 'fx-1',
          mustHaveSkills: 80,
          missingMustHaveSkills: ['GraphQL'],
        }),
        fit_insight: 'You match most of the required skills.',
        scored_at: scoredAt,
      });
      expect(first.create).toEqual({
        auth0_user_id: USER,
        source: 'fixture',
        external_job_id: 'fx-1',
        ...first.update,
      });
    });

    it('does nothing for no matches', async () => {
      await service.upsertMany(USER, [], new Map(), new Date());

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('getForJobs', () => {
    it('maps stored rows to wire scores, ignoring the same id from another source', async () => {
      const stored = score('fx-1', 82);
      prisma.jobMatchResult.findMany.mockResolvedValue([
        {
          source: 'fixture',
          external_job_id: 'fx-1',
          overall: 82,
          score: stored,
          fit_insight: stored.fitInsight,
          scored_at: new Date('2026-10-07T12:00:00.000Z'),
        },
        {
          source: 'jsearch',
          external_job_id: 'fx-1',
          overall: 10,
          score: {},
          fit_insight: 'other',
          scored_at: new Date('2026-10-07T12:00:00.000Z'),
        },
      ]);

      const found = await service.getForJobs(USER, [
        { source: 'fixture', jobId: 'fx-1' },
        { source: 'fixture', jobId: 'fx-9' },
      ]);

      expect(prisma.jobMatchResult.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            external_job_id: { in: ['fx-1', 'fx-9'] },
          },
        }),
      );
      expect([...found.keys()]).toEqual(['fixture:fx-1']);
      expect(found.get('fixture:fx-1')).toMatchObject({
        jobId: 'fx-1',
        overall: 82,
        tier: 'strong',
        scoredAt: '2026-10-07T12:00:00.000Z',
      });
    });

    it('skips the query for no refs', async () => {
      await expect(service.getForJobs(USER, [])).resolves.toEqual(new Map());
      expect(prisma.jobMatchResult.findMany).not.toHaveBeenCalled();
    });
  });
});
