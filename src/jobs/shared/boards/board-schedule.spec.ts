import {
  BOARD_DUE_SLACK_MS,
  BOARD_LAST_ERROR_MAX_CHARS,
  boardAfterRead,
  boardClaim,
  boardIntervalDays,
  type BoardScheduleState,
  isBoardQuarantined,
} from './board-schedule';

const NOW = new Date('2026-10-20T06:30:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** The due time `days` daily runs after {@link NOW}. */
function dueIn(days: number): Date {
  return new Date(NOW.getTime() + days * DAY - BOARD_DUE_SLACK_MS);
}

function board(
  overrides: Partial<BoardScheduleState> = {},
): BoardScheduleState {
  return {
    status: 'pending',
    last_read_had_jobs: false,
    unfinished_reads: 1,
    consecutive_missing: 0,
    consecutive_failures: 0,
    ...overrides,
  };
}

describe('boardAfterRead', () => {
  it('makes a board that listed jobs active, due on the next run', () => {
    expect(
      boardAfterRead(
        board({ consecutive_failures: 2, consecutive_missing: 1 }),
        { kind: 'listed', openJobs: 94 },
        NOW,
      ),
    ).toEqual({
      status: 'active',
      next_refresh_at: dueIn(1),
      unfinished_reads: 0,
      consecutive_missing: 0,
      consecutive_failures: 0,
      last_error: null,
      last_read_at: NOW,
      last_read_had_jobs: true,
      open_jobs: 94,
    });
  });

  it('confirms an empty board on the next run when its read before had jobs', () => {
    const update = boardAfterRead(
      board({ status: 'active', last_read_had_jobs: true }),
      { kind: 'listed', openJobs: 0 },
      NOW,
    );
    expect(update).toMatchObject({
      status: 'empty',
      next_refresh_at: dueIn(1),
      last_read_had_jobs: false,
      open_jobs: 0,
      unfinished_reads: 0,
    });
  });

  it('reads an empty board again after 7 days when its read before had none', () => {
    expect(
      boardAfterRead(board(), { kind: 'listed', openJobs: 0 }, NOW),
    ).toMatchObject({ status: 'empty', next_refresh_at: dueIn(7) });
    expect(
      boardAfterRead(
        board({ status: 'empty', last_read_had_jobs: false }),
        { kind: 'listed', openJobs: 0 },
        NOW,
      ),
    ).toMatchObject({ status: 'empty', next_refresh_at: dueIn(7) });
  });

  it('backs a missing board off 1 day, then 6, and retires it at the third 404', () => {
    const first = boardAfterRead(
      board({ status: 'active', last_read_had_jobs: true }),
      { kind: 'missing' },
      NOW,
    );
    expect(first).toEqual({
      status: 'missing',
      next_refresh_at: dueIn(1),
      unfinished_reads: 0,
      consecutive_missing: 1,
      consecutive_failures: 0,
      last_error: null,
      last_read_at: NOW,
      last_read_had_jobs: false,
      open_jobs: 0,
    });

    const second = boardAfterRead(
      board({ status: 'missing', consecutive_missing: 1 }),
      { kind: 'missing' },
      NOW,
    );
    expect(second).toMatchObject({
      status: 'missing',
      next_refresh_at: dueIn(6),
      consecutive_missing: 2,
    });

    const third = boardAfterRead(
      board({ status: 'missing', consecutive_missing: 2 }),
      { kind: 'missing' },
      NOW,
    );
    expect(third).toMatchObject({
      status: 'retired',
      next_refresh_at: null,
      consecutive_missing: 3,
      unfinished_reads: 0,
    });
  });

  it('brings a missing board back to active once it lists jobs again', () => {
    expect(
      boardAfterRead(
        board({ status: 'missing', consecutive_missing: 2 }),
        { kind: 'listed', openJobs: 3 },
        NOW,
      ),
    ).toMatchObject({
      status: 'active',
      consecutive_missing: 0,
      next_refresh_at: dueIn(1),
    });
  });

  it('counts a failure, keeps the status and read results, and waits for the next run', () => {
    const update = boardAfterRead(
      board({
        status: 'empty',
        consecutive_missing: 0,
        consecutive_failures: 1,
        unfinished_reads: 1,
      }),
      { kind: 'failed', error: 'HTTP 503' },
      NOW,
    );
    expect(update).toEqual({
      status: 'empty',
      next_refresh_at: dueIn(1),
      unfinished_reads: 0,
      consecutive_missing: 0,
      consecutive_failures: 2,
      last_error: 'HTTP 503',
    });
    expect(update).not.toHaveProperty('last_read_at');
    expect(update).not.toHaveProperty('open_jobs');
    expect(update).not.toHaveProperty('last_read_had_jobs');
  });

  it('keeps a pending board pending, and the 404 count of a missing one, on failure', () => {
    expect(
      boardAfterRead(board(), { kind: 'failed', error: 'timeout' }, NOW),
    ).toMatchObject({ status: 'pending', consecutive_failures: 1 });
    expect(
      boardAfterRead(
        board({ status: 'missing', consecutive_missing: 2 }),
        { kind: 'failed', error: 'timeout' },
        NOW,
      ),
    ).toMatchObject({ status: 'missing', consecutive_missing: 2 });
  });

  it(`keeps the first ${BOARD_LAST_ERROR_MAX_CHARS} characters of an error`, () => {
    const update = boardAfterRead(
      board(),
      { kind: 'failed', error: 'x'.repeat(500) },
      NOW,
    );
    expect(update.last_error).toHaveLength(BOARD_LAST_ERROR_MAX_CHARS);
  });

  it('makes a board read late in a run due at the start of the run a day on', () => {
    // Read at 10:00, five hours into a 06:00 run: due at 06:00 the next day.
    const late = new Date('2026-10-20T10:00:00.000Z');
    const update = boardAfterRead(
      board(),
      { kind: 'listed', openJobs: 1 },
      late,
    );
    expect(update.next_refresh_at).toEqual(
      new Date('2026-10-21T06:00:00.000Z'),
    );
    expect(BOARD_DUE_SLACK_MS).toBe(4 * HOUR);
  });
});

describe('boardIntervalDays', () => {
  it.each<[Partial<BoardScheduleState>, number]>([
    [{ status: 'pending' }, 1],
    [{ status: 'active', last_read_had_jobs: true }, 1],
    [{ status: 'empty', last_read_had_jobs: true }, 1],
    [{ status: 'empty', last_read_had_jobs: false }, 7],
    [{ status: 'missing', consecutive_missing: 1 }, 1],
    [{ status: 'missing', consecutive_missing: 2 }, 6],
  ])('of %p is %p', (state, days) => {
    expect(boardIntervalDays(board(state))).toBe(days);
  });
});

describe('boardClaim', () => {
  it('records the start, counts an unfinished read and moves the board one interval on', () => {
    expect(boardClaim(board({ unfinished_reads: 0 }), NOW)).toEqual({
      read_started_at: NOW,
      unfinished_reads: 1,
      next_refresh_at: dueIn(1),
    });
    expect(
      boardClaim(
        board({
          status: 'empty',
          last_read_had_jobs: false,
          unfinished_reads: 1,
        }),
        NOW,
      ),
    ).toEqual({
      read_started_at: NOW,
      unfinished_reads: 2,
      next_refresh_at: dueIn(7),
    });
  });
});

describe('isBoardQuarantined', () => {
  it('skips a board after two reads that never finished', () => {
    expect(isBoardQuarantined({ unfinished_reads: 0 })).toBe(false);
    expect(isBoardQuarantined({ unfinished_reads: 1 })).toBe(false);
    expect(isBoardQuarantined({ unfinished_reads: 2 })).toBe(true);
    expect(isBoardQuarantined({ unfinished_reads: 5 })).toBe(true);
  });
});
