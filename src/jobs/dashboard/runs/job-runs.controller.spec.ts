import { HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import { JobRunsController } from './job-runs.controller';
import type { MatchRunsService } from './match-runs.service';
import type { SearchRunsService } from './search-runs.service';

const USER = 'auth0|controller';
const req = {
  user: { auth0_user_id: USER },
  ip: '203.0.113.7',
  headers: { 'user-agent': 'Mozilla/5.0 (test)' },
} as unknown as AuthenticatedRequest;

describe('JobRunsController', () => {
  const searchRuns = {
    start: jest.fn().mockResolvedValue({ id: 's1', status: 'queued' }),
    getLatest: jest.fn().mockResolvedValue(null),
    get: jest.fn().mockResolvedValue({ id: 's1' }),
  };
  const matchRuns = {
    estimate: jest.fn().mockResolvedValue({ totalJobs: 1 }),
    start: jest.fn().mockResolvedValue({ id: 'm1', status: 'queued' }),
    getActive: jest.fn().mockResolvedValue({ id: 'm1' }),
    get: jest.fn().mockResolvedValue({ id: 'm1' }),
  };
  const controller = new JobRunsController(
    searchRuns as unknown as SearchRunsService,
    matchRuns as unknown as MatchRunsService,
  );

  it('answers both starts with 202 Accepted and the estimate with 200', () => {
    const httpCode = (method: keyof JobRunsController) =>
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        JobRunsController.prototype[method],
      ) as number;

    expect(httpCode('startSearchRun')).toBe(HttpStatus.ACCEPTED);
    expect(httpCode('startMatchRun')).toBe(HttpStatus.ACCEPTED);
    expect(httpCode('estimateMatchRun')).toBe(HttpStatus.OK);
  });

  it('validates run ids as UUIDs', () => {
    for (const method of ['getSearchRun', 'getMatchRun'] as const) {
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        JobRunsController,
        method,
      ) as Record<string, { data?: string; pipes: unknown[] }>;
      const runId = Object.values(args).find((arg) => arg.data === 'runId');
      expect(runId?.pipes).toContain(ParseUUIDPipe);
    }
  });

  it('starts runs for the signed-in user', async () => {
    await expect(
      controller.startSearchRun(req, { autoFreeMatch: true }),
    ).resolves.toEqual({ id: 's1', status: 'queued' });
    expect(searchRuns.start).toHaveBeenCalledWith(
      USER,
      { autoFreeMatch: true },
      // The end user's IP and User-Agent, passed on in memory.
      { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' },
    );

    await controller.startMatchRun(req, {
      postingIds: ['p1'],
      expectFree: true,
    });
    expect(matchRuns.start).toHaveBeenCalledWith(USER, {
      postingIds: ['p1'],
      expectFree: true,
    });

    await controller.estimateMatchRun(req, { postingIds: ['p1'] });
    expect(matchRuns.estimate).toHaveBeenCalledWith(USER, ['p1']);
  });

  it('wraps the latest search run in { run } and the active match runs in { run, runs }', async () => {
    await expect(controller.getLatestSearchRun(req)).resolves.toEqual({
      run: null,
    });
    await expect(controller.getActiveMatchRun(req)).resolves.toEqual({
      run: { id: 'm1' },
      runs: [{ id: 'm1' }],
    });
  });

  it('reads one run of the signed-in user', async () => {
    await controller.getSearchRun(req, 's1');
    await controller.getMatchRun(req, 'm1');

    expect(searchRuns.get).toHaveBeenCalledWith(USER, 's1');
    expect(matchRuns.get).toHaveBeenCalledWith(USER, 'm1');
  });
});
