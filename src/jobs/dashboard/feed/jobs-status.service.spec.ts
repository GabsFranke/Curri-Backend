import type { JobSearchRun } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { JobSearchService } from '../../shared/services/job-search.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import { JobsStatusService } from './jobs-status.service';

const USER = 'auth0|user-1';

function finishedRun(overrides: Partial<JobSearchRun> = {}): JobSearchRun {
  return {
    id: 'run-2',
    auth0_user_id: USER,
    status: 'completed',
    started_at: new Date('2026-10-08T10:00:00.000Z'),
    finished_at: new Date('2026-10-08T10:00:20.000Z'),
    created_at: new Date('2026-10-08T09:59:59.000Z'),
    updated_at: new Date('2026-10-08T10:00:21.000Z'),
    postings_found: 37,
    new_postings: 12,
    ...overrides,
  } as JobSearchRun;
}

describe('JobsStatusService', () => {
  let prisma: {
    savedJobSearch: { count: jest.Mock };
    jobSearchRun: { findFirst: jest.Mock };
  };
  let userState: { freeScoresLeft: jest.Mock; countFilledSections: jest.Mock };
  let jobSearch: { getRegisteredSources: jest.Mock };
  let service: JobsStatusService;

  beforeEach(() => {
    prisma = {
      savedJobSearch: { count: jest.fn().mockResolvedValue(4) },
      jobSearchRun: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    userState = {
      freeScoresLeft: jest.fn().mockResolvedValue(25),
      countFilledSections: jest.fn().mockResolvedValue(3),
    };
    jobSearch = {
      getRegisteredSources: jest.fn().mockReturnValue(['fixture']),
    };
    service = new JobsStatusService(
      prisma as unknown as PrismaService,
      userState as unknown as JobsUserStateService,
      jobSearch as unknown as JobSearchService,
    );
  });

  it('reports a first-time user: every free score left, no previous search', async () => {
    await expect(service.getStatus(USER)).resolves.toEqual({
      freeScoresLeft: 25,
      freeScoresTotal: 25,
      freeMatchAvailable: true,
      freeMatchUsed: false,
      profileSectionsFilled: 3,
      profileSectionsRequired: 1,
      freeMatchJobLimit: 25,
      paidMatchJobLimit: 50,
      savedSearchesCount: 4,
      hasPreviousSearch: false,
      lastCompletedRun: null,
      providers: ['fixture'],
    });
    expect(prisma.savedJobSearch.count).toHaveBeenCalledWith({
      where: { auth0_user_id: USER },
    });
  });

  it.each([
    [25, 0, false, false],
    [25, 1, true, false],
    [3, 4, true, false],
    [0, 5, false, true],
  ])(
    '%i free scores left with %i filled sections: freeMatchAvailable %s, freeMatchUsed %s',
    async (left, filled, available, used) => {
      userState.freeScoresLeft.mockResolvedValue(left);
      userState.countFilledSections.mockResolvedValue(filled);

      const status = await service.getStatus(USER);

      expect(status.freeScoresLeft).toBe(left);
      expect(status.freeMatchAvailable).toBe(available);
      expect(status.freeMatchUsed).toBe(used);
    },
  );

  it('summarizes the latest completed or partial run', async () => {
    prisma.jobSearchRun.findFirst.mockResolvedValue(
      finishedRun({ status: 'partial' }),
    );

    const status = await service.getStatus(USER);

    expect(prisma.jobSearchRun.findFirst).toHaveBeenCalledWith({
      where: { auth0_user_id: USER, status: { in: ['completed', 'partial'] } },
      orderBy: { created_at: 'desc' },
    });
    expect(status.hasPreviousSearch).toBe(true);
    expect(status.lastCompletedRun).toEqual({
      id: 'run-2',
      status: 'partial',
      startedAt: '2026-10-08T10:00:00.000Z',
      finishedAt: '2026-10-08T10:00:20.000Z',
      postingsFound: 37,
      newPostings: 12,
    });
  });

  it('falls back to the creation and update times when a run lacks its timestamps', async () => {
    prisma.jobSearchRun.findFirst.mockResolvedValue(
      finishedRun({ started_at: null, finished_at: null }),
    );

    const { lastCompletedRun } = await service.getStatus(USER);

    expect(lastCompletedRun).toMatchObject({
      status: 'completed',
      startedAt: '2026-10-08T09:59:59.000Z',
      finishedAt: '2026-10-08T10:00:21.000Z',
    });
  });

  it('no longer reports the v1 lastSearch or savedJobsCount', async () => {
    const status = await service.getStatus(USER);

    expect(status).not.toHaveProperty('lastSearch');
    expect(status).not.toHaveProperty('savedJobsCount');
  });
});
