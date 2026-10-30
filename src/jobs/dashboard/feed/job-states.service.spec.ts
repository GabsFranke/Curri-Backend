import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { JobStatesService } from './job-states.service';

const USER = 'auth0|user-1';
const OTHER_USER = 'auth0|user-2';
const POSTING = '11111111-1111-4111-8111-111111111111';
const FOREIGN_POSTING = '22222222-2222-4222-8222-222222222222';
const FOUND_AT = new Date('2026-10-01T10:00:00.000Z');

type Row = Record<string, unknown> & {
  auth0_user_id: string;
  posting_id: string;
};
type Where = Record<string, unknown>;

/**
 * In-memory `user_job_states` with the `updateMany` / `findUnique`
 * semantics the service relies on (equality, `null`, `{ not: null }`).
 */
function fakePrisma(rows: Row[], cvIds: string[]) {
  const matches = (row: Row, where: Where): boolean =>
    Object.entries(where).every(([key, condition]) => {
      // `posting: { source }` reads the row's `source`, `jsearch` by default.
      if (key === 'posting') {
        return (row.source ?? 'jsearch') === (condition as Where).source;
      }
      if (condition === null) return row[key] === null;
      if (typeof condition === 'object' && 'not' in condition) {
        return row[key] !== null;
      }
      return row[key] === condition;
    });

  return {
    userJobState: {
      updateMany: jest.fn(({ where, data }: { where: Where; data: Where }) => {
        const hit = rows.filter((row) => matches(row, where));
        hit.forEach((row) => Object.assign(row, data));
        return Promise.resolve({ count: hit.length });
      }),
      deleteMany: jest.fn(({ where }: { where: Where }) => {
        const kept = rows.filter((row) => !matches(row, where));
        const count = rows.length - kept.length;
        rows.splice(0, rows.length, ...kept);
        return Promise.resolve({ count });
      }),
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: string;
              posting_id: string;
            };
          };
        }) => {
          const key = where.auth0_user_id_posting_id;
          return Promise.resolve(
            rows.find(
              (row) =>
                row.auth0_user_id === key.auth0_user_id &&
                row.posting_id === key.posting_id,
            ) ?? null,
          );
        },
      ),
    },
    cvMetadata: {
      count: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(cvIds.includes(where.id) ? 1 : 0),
      ),
    },
  };
}

function row(overrides: Partial<Row> = {}): Row {
  return {
    auth0_user_id: USER,
    posting_id: POSTING,
    first_found_at: FOUND_AT,
    last_found_at: FOUND_AT,
    seen_at: null,
    saved_at: null,
    hidden_at: null,
    applied_at: null,
    tailored_cv_id: null,
    ...overrides,
  };
}

async function expectJobNotFound(promise: Promise<unknown>): Promise<void> {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpException);
  expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
  expect((error as HttpException).getResponse()).toMatchObject({
    code: 'JOB_NOT_FOUND',
  });
}

describe('JobStatesService', () => {
  let rows: Row[];
  let prisma: ReturnType<typeof fakePrisma>;
  let service: JobStatesService;

  beforeEach(() => {
    rows = [
      row(),
      row({ auth0_user_id: OTHER_USER, posting_id: FOREIGN_POSTING }),
    ];
    prisma = fakePrisma(rows, ['cv-1']);
    service = new JobStatesService(prisma as unknown as PrismaService);
  });

  const SET_ONCE = [
    ['markSeen', 'seen_at', 'seenAt'],
    ['save', 'saved_at', 'savedAt'],
    ['hide', 'hidden_at', 'hiddenAt'],
    ['markApplied', 'applied_at', 'appliedAt'],
  ] as const;

  describe.each(SET_ONCE)('%s', (method, column, field) => {
    it(`sets ${column} and returns the full state`, async () => {
      const response = await service[method](USER, POSTING);

      expect(response.postingId).toBe(POSTING);
      expect(response.state).toEqual(
        expect.objectContaining({
          firstFoundAt: FOUND_AT.toISOString(),
          lastFoundAt: FOUND_AT.toISOString(),
          tailoredCvId: null,
        }),
      );
      expect(response.state[field]).toEqual(expect.any(String));
      expect(prisma.userJobState.updateMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, posting_id: POSTING, [column]: null },
        data: { [column]: expect.any(Date) },
      });
    });

    it('is idempotent: a second call keeps the first time', async () => {
      const first = await service[method](USER, POSTING);
      const second = await service[method](USER, POSTING);

      expect(second.state[field]).toBe(first.state[field]);
      const results = await Promise.all(
        prisma.userJobState.updateMany.mock.results.map(
          (result) => result.value,
        ),
      );
      expect(results.map((result) => result.count)).toEqual([1, 0]);
    });

    it('answers 404 JOB_NOT_FOUND for a posting of another user and leaves it alone', async () => {
      await expectJobNotFound(service[method](USER, FOREIGN_POSTING));

      expect(rows[1][column]).toBeNull();
    });
  });

  const CLEAR = [
    ['unsave', 'save', 'saved_at', 'savedAt'],
    ['unhide', 'hide', 'hidden_at', 'hiddenAt'],
    ['unmarkApplied', 'markApplied', 'applied_at', 'appliedAt'],
  ] as const;

  describe.each(CLEAR)('%s', (method, setter, column, field) => {
    it(`clears ${column}`, async () => {
      await service[setter](USER, POSTING);

      const response = await service[method](USER, POSTING);

      expect(response.state[field]).toBeNull();
      expect(rows[0][column]).toBeNull();
    });

    it('is idempotent: clearing an unset mark writes nothing', async () => {
      const response = await service[method](USER, POSTING);

      expect(response.state[field]).toBeNull();
      expect(prisma.userJobState.updateMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          posting_id: POSTING,
          [column]: { not: null },
        },
        data: { [column]: null },
      });
      await expect(
        prisma.userJobState.updateMany.mock.results[0].value,
      ).resolves.toEqual({ count: 0 });
    });

    it('answers 404 JOB_NOT_FOUND for a posting of another user', async () => {
      rows[1][column] = new Date();

      await expectJobNotFound(service[method](USER, FOREIGN_POSTING));

      expect(rows[1][column]).toEqual(expect.any(Date));
    });
  });

  describe('unsave of a pasted posting', () => {
    it('deletes its state row and answers the state as unsaved', async () => {
      rows[0].source = 'manual';
      rows[0].saved_at = FOUND_AT;

      const response = await service.unsave(USER, POSTING);

      expect(response.state.savedAt).toBeNull();
      expect(rows).toHaveLength(1);
      expect(rows[0].auth0_user_id).toBe(OTHER_USER);
    });

    it.each([
      ['applied to', 'applied_at', FOUND_AT],
      ['tailored a CV for', 'tailored_cv_id', 'cv-1'],
    ])(
      'keeps the row of one the user %s',
      async (_what: string, column: string, value: unknown) => {
        rows[0].source = 'manual';
        rows[0].saved_at = FOUND_AT;
        rows[0][column] = value;

        await service.unsave(USER, POSTING);

        expect(rows).toHaveLength(2);
        expect(rows[0].saved_at).toBeNull();
      },
    );

    it('keeps the row of a posting found by a search', async () => {
      rows[0].saved_at = FOUND_AT;

      await service.unsave(USER, POSTING);

      expect(rows).toHaveLength(2);
      expect(rows[0].saved_at).toBeNull();
    });
  });

  it('hiding keeps the saved mark (saved postings stay in the saved view)', async () => {
    await service.save(USER, POSTING);
    const response = await service.hide(USER, POSTING);

    expect(response.state.savedAt).toEqual(expect.any(String));
    expect(response.state.hiddenAt).toEqual(expect.any(String));
  });

  it('reports the tailored CV while it still exists for the user', async () => {
    rows[0].tailored_cv_id = 'cv-1';

    const response = await service.markSeen(USER, POSTING);

    expect(response.state.tailoredCvId).toBe('cv-1');
    expect(prisma.cvMetadata.count).toHaveBeenCalledWith({
      where: { id: 'cv-1', auth0_user_id: USER },
    });
  });

  it('reports a deleted tailored CV as null', async () => {
    rows[0].tailored_cv_id = 'cv-deleted';

    const response = await service.save(USER, POSTING);

    expect(response.state.tailoredCvId).toBeNull();
  });

  it('makes no CV query when the posting was never tailored', async () => {
    await service.hide(USER, POSTING);

    expect(prisma.cvMetadata.count).not.toHaveBeenCalled();
  });

  describe('clearCustomDescription', () => {
    const NO_MATCH = {
      match_overall: null,
      match_tier: null,
      match_score: Prisma.DbNull,
      match_scored_at: null,
      match_profile_fingerprint: null,
      match_content_hash: null,
      match_scorer_version: null,
    };
    const where = {
      auth0_user_id: USER,
      posting_id: POSTING,
      custom_description_updated_at: { not: null },
    };
    const cleared = {
      custom_description: null,
      custom_description_updated_at: null,
    };

    it('also clears the score of an excerpt, in the same write: it came from the text that is gone', async () => {
      prisma.userJobState.updateMany = jest
        .fn()
        .mockResolvedValue({ count: 1 });

      await service.clearCustomDescription(USER, POSTING);

      expect(prisma.userJobState.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.userJobState.updateMany).toHaveBeenCalledWith({
        where: { AND: [where, { posting: { description_complete: false } }] },
        data: { ...cleared, ...NO_MATCH },
      });
    });

    it('clears every match column with it, the scorer version included', async () => {
      prisma.userJobState.updateMany = jest
        .fn()
        .mockResolvedValue({ count: 1 });

      await service.clearCustomDescription(USER, POSTING);

      const [[{ data }]] = (prisma.userJobState.updateMany as jest.Mock).mock
        .calls as [[{ data: Record<string, unknown> }]];
      const matchColumns = Object.keys(data)
        .filter((key) => key.startsWith('match_'))
        .sort();
      expect(matchColumns).toEqual([
        'match_content_hash',
        'match_overall',
        'match_profile_fingerprint',
        'match_score',
        'match_scored_at',
        'match_scorer_version',
        'match_tier',
      ]);
      expect(data).toMatchObject({ match_scorer_version: null });
    });

    it('keeps the score of a complete posting (it shows as outdated)', async () => {
      prisma.userJobState.updateMany = jest
        .fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });

      await service.clearCustomDescription(USER, POSTING);

      expect(prisma.userJobState.updateMany).toHaveBeenCalledTimes(2);
      expect(prisma.userJobState.updateMany).toHaveBeenLastCalledWith({
        where,
        data: cleared,
      });
    });
  });
});
