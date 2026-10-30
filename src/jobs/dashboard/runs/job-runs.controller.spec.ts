import { HttpStatus, ParseUUIDPipe, RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import {
  USER_THROTTLER_NAME,
  UserThrottlerGuard,
} from '../../../common/guards/user-throttle.guard';
import {
  JobRunsController,
  MANUAL_POSTING_RATE_LIMIT,
} from './job-runs.controller';
import type { ManualPostingsService } from './manual-postings.service';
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
  const active = { run: { id: 'm1' }, runs: [{ id: 'm1' }] };
  const matchRuns = {
    estimate: jest.fn().mockResolvedValue({ totalJobs: 1 }),
    start: jest.fn().mockResolvedValue({ id: 'm1', status: 'queued' }),
    getActive: jest.fn().mockResolvedValue(active),
    get: jest.fn().mockResolvedValue({ id: 'm1' }),
    cancel: jest.fn().mockResolvedValue({ id: 'm1', status: 'cancelled' }),
    scoreCard: jest.fn().mockResolvedValue({ postingId: 'p1' }),
  };
  const manualPostings = {
    score: jest.fn().mockResolvedValue({ postingId: 'p2', scoring: 'queued' }),
  };
  const controller = new JobRunsController(
    searchRuns as unknown as SearchRunsService,
    matchRuns as unknown as MatchRunsService,
    manualPostings as unknown as ManualPostingsService,
  );

  const httpCode = (method: keyof JobRunsController) =>
    Reflect.getMetadata(
      HTTP_CODE_METADATA,
      JobRunsController.prototype[method],
    ) as number;

  it('answers the starts and a card score with 202 Accepted, the estimate and a cancel with 200', () => {
    expect(httpCode('startSearchRun')).toBe(HttpStatus.ACCEPTED);
    expect(httpCode('startMatchRun')).toBe(HttpStatus.ACCEPTED);
    expect(httpCode('scorePosting')).toBe(HttpStatus.ACCEPTED);
    expect(httpCode('scoreManualPosting')).toBe(HttpStatus.ACCEPTED);
    expect(httpCode('estimateMatchRun')).toBe(HttpStatus.OK);
    expect(httpCode('cancelMatchRun')).toBe(HttpStatus.OK);
  });

  it('routes a cancel as DELETE match-runs/:runId and a card score as POST postings/:postingId/score', () => {
    const route = (method: keyof JobRunsController) => [
      Reflect.getMetadata(
        METHOD_METADATA,
        JobRunsController.prototype[method],
      ) as RequestMethod,
      Reflect.getMetadata(
        PATH_METADATA,
        JobRunsController.prototype[method],
      ) as string,
    ];

    expect(route('cancelMatchRun')).toEqual([
      RequestMethod.DELETE,
      'match-runs/:runId',
    ]);
    expect(route('scorePosting')).toEqual([
      RequestMethod.POST,
      'postings/:postingId/score',
    ]);
    expect(route('scoreManualPosting')).toEqual([
      RequestMethod.POST,
      'postings/manual',
    ]);
  });

  it('validates run and posting ids as UUIDs', () => {
    for (const [method, name] of [
      ['getSearchRun', 'runId'],
      ['getMatchRun', 'runId'],
      ['cancelMatchRun', 'runId'],
      ['scorePosting', 'postingId'],
    ] as const) {
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        JobRunsController,
        method,
      ) as Record<string, { data?: string; pipes: unknown[] }>;
      const param = Object.values(args).find((arg) => arg.data === name);
      expect(param?.pipes).toContain(ParseUUIDPipe);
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
      selection: undefined,
      postingIds: ['p1'],
      expectFree: true,
      maxCostCents: undefined,
    });

    const selection = { kind: 'top' as const, n: 5 };
    await controller.startMatchRun(req, { selection, maxCostCents: 7.5 });
    expect(matchRuns.start).toHaveBeenLastCalledWith(USER, {
      selection,
      postingIds: undefined,
      expectFree: undefined,
      maxCostCents: 7.5,
    });

    await controller.estimateMatchRun(req, { selection });
    expect(matchRuns.estimate).toHaveBeenCalledWith(USER, {
      selection,
      postingIds: undefined,
    });
  });

  it('wraps the latest search run in { run } and returns the active match runs as { run, runs }', async () => {
    await expect(controller.getLatestSearchRun(req)).resolves.toEqual({
      run: null,
    });
    await expect(controller.getActiveMatchRuns(req)).resolves.toBe(active);
    expect(matchRuns.getActive).toHaveBeenCalledWith(USER);
  });

  it('reads, cancels and scores for the signed-in user', async () => {
    await controller.getSearchRun(req, 's1');
    await controller.getMatchRun(req, 'm1');
    await controller.cancelMatchRun(req, 'm1');
    await controller.scorePosting(req, 'p1');

    expect(searchRuns.get).toHaveBeenCalledWith(USER, 's1');
    expect(matchRuns.get).toHaveBeenCalledWith(USER, 'm1');
    expect(matchRuns.cancel).toHaveBeenCalledWith(USER, 'm1');
    expect(matchRuns.scoreCard).toHaveBeenCalledWith(USER, 'p1');
  });

  it('scores a pasted job for the signed-in user', async () => {
    const body = { title: 'Engineer', description: 'x'.repeat(200) };

    await expect(controller.scoreManualPosting(req, body)).resolves.toEqual({
      postingId: 'p2',
      scoring: 'queued',
    });
    expect(manualPostings.score).toHaveBeenCalledWith(USER, body);
  });

  it('throttles a paste to 10 a minute per user (after the JWT guard), and no other route', () => {
    const throttle = (method: keyof JobRunsController, key: string) =>
      Reflect.getMetadata(
        `THROTTLER:${key}${USER_THROTTLER_NAME}`,
        JobRunsController.prototype[method],
      ) as unknown;
    const guards = (method: keyof JobRunsController) =>
      (Reflect.getMetadata('__guards__', JobRunsController.prototype[method]) ??
        []) as unknown[];

    expect(MANUAL_POSTING_RATE_LIMIT).toBe(10);
    expect(throttle('scoreManualPosting', 'LIMIT')).toBe(10);
    expect(throttle('scoreManualPosting', 'TTL')).toBe(60_000);
    expect(guards('scoreManualPosting')).toEqual([UserThrottlerGuard]);
    expect(throttle('scorePosting', 'LIMIT')).toBeUndefined();
    expect(guards('scorePosting')).toEqual([]);
  });
});
