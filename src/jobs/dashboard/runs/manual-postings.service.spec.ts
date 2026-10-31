import { HttpException, HttpStatus } from '@nestjs/common';
import type { JobPosting } from '@prisma/client';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/match-judge.reply';
import { contentHashForUser } from '../core/custom-description.util';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import type { PostingData } from '../../shared/postings/posting.mapper';
import {
  MAX_MANUAL_POSTINGS,
  ManualPostingsService,
  manualPostingExternalId,
} from './manual-postings.service';
import type { MatchRunsService } from './match-runs.service';

const USER = 'auth0|paster';
const OTHER = 'auth0|other';
const TEXT = `We are hiring a backend engineer. ${'Node.js, PostgreSQL. '.repeat(12)}`;

describe('ManualPostingsService', () => {
  let upserts: Array<{
    where: { source_external_id: { source: string; external_id: string } };
    create: PostingData;
    update: Partial<PostingData>;
  }>;
  let prisma: {
    appUser: { findUnique: jest.Mock };
    jobPosting: { upsert: jest.Mock; deleteMany: jest.Mock };
    userJobState: {
      count: jest.Mock;
      deleteMany: jest.Mock;
      findUnique: jest.Mock;
    };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let matchRuns: { scoreCard: jest.Mock };
  let userState: { countFilledSections: jest.Mock };
  let fingerprints: { compute: jest.Mock };
  let logger: { setContext: jest.Mock; warn: jest.Mock };
  let service: ManualPostingsService;

  beforeEach(() => {
    upserts = [];
    prisma = {
      appUser: {
        findUnique: jest.fn().mockResolvedValue({ auth0_user_id: USER }),
      },
      jobPosting: {
        upsert: jest.fn((args: (typeof upserts)[number]) => {
          upserts.push(args);
          return Promise.resolve({
            id: `id-of-${args.create.external_id.slice(0, 8)}`,
            ...args.create,
          } as unknown as JobPosting);
        }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      userJobState: {
        count: jest.fn().mockResolvedValue(0),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        // The state row of a posting pasted before: not scored.
        findUnique: jest.fn().mockResolvedValue({
          match_score: null,
          match_scored_at: null,
        }),
      },
      $transaction: jest.fn((ops: Array<Promise<unknown>>) => Promise.all(ops)),
      // The state row: inserted by this paste.
      $queryRaw: jest.fn().mockResolvedValue([{ inserted: true }]),
    };
    matchRuns = {
      scoreCard: jest.fn((_userId: string, postingId: string) =>
        Promise.resolve({
          postingId,
          scoring: 'queued',
          run: { id: 'run-1' },
        }),
      ),
    };
    userState = { countFilledSections: jest.fn().mockResolvedValue(3) };
    fingerprints = { compute: jest.fn().mockResolvedValue('fp-1') };
    logger = { setContext: jest.fn(), warn: jest.fn() };
    const postings = new JobPostingsService(
      prisma as never,
      { debug: jest.fn(), warn: jest.fn() } as never,
      { toUsd: () => null } as never,
    );
    service = new ManualPostingsService(
      prisma as never,
      postings,
      matchRuns as unknown as MatchRunsService,
      userState as never,
      fingerprints as never,
      logger as never,
    );
  });

  /** The error `promise` rejects with. */
  const rejection = (promise: Promise<unknown>): Promise<HttpException> =>
    promise.then(
      () => {
        throw new Error('expected a rejection');
      },
      (error: unknown) => error as HttpException,
    );

  const postingIdOf = (text: string) =>
    `id-of-${manualPostingExternalId(USER, text).slice(0, 8)}`;

  it('stores the pasted job as a complete manual posting keyed by a hash of the user and the text', async () => {
    await service.score(USER, {
      title: 'Backend Engineer',
      company: 'Globex',
      description: TEXT,
      url: 'https://jobs.example.test/42',
    });

    expect(upserts).toHaveLength(1);
    const [{ where, create }] = upserts;
    expect(where.source_external_id).toEqual({
      source: 'manual',
      external_id: manualPostingExternalId(USER, TEXT),
    });
    expect(create).toMatchObject({
      source: 'manual',
      title: 'Backend Engineer',
      company: 'Globex',
      description: TEXT,
      description_complete: true,
      url: 'https://jobs.example.test/42',
      posted_at: null,
    });
  });

  describe('with score false', () => {
    it('stores the posting and the state row, queues no run and answers run null', async () => {
      const answer = await service.score(USER, {
        description: TEXT,
        score: false,
      });

      expect(answer).toEqual({
        postingId: postingIdOf(TEXT),
        scoring: null,
        run: null,
      });
      expect(upserts).toHaveLength(1);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(matchRuns.scoreCard).not.toHaveBeenCalled();
    });

    it('still applies the profile check and the cap', async () => {
      userState.countFilledSections.mockResolvedValue(0);
      const empty = await rejection(
        service.score(USER, { description: TEXT, score: false }),
      );
      expect(empty.getResponse()).toMatchObject({ code: 'PROFILE_EMPTY' });

      userState.countFilledSections.mockResolvedValue(3);
      prisma.userJobState.count
        .mockResolvedValueOnce(MAX_MANUAL_POSTINGS)
        .mockResolvedValueOnce(0);
      const full = await rejection(
        service.score(USER, { description: TEXT, score: false }),
      );
      expect(full.getResponse()).toMatchObject({
        code: 'MANUAL_POSTINGS_LIMIT',
      });
      expect(prisma.jobPosting.upsert).not.toHaveBeenCalled();
    });

    it('scores by default and when score is true', async () => {
      await service.score(USER, { description: TEXT });
      await service.score(USER, { description: TEXT, score: true });

      expect(matchRuns.scoreCard).toHaveBeenCalledTimes(2);
    });
  });

  it('fills a missing title, company and link with blanks and drops a link that is not http(s)', async () => {
    await service.score(USER, { description: TEXT });
    await service.score(USER, {
      description: TEXT,
      url: 'javascript:alert(1)',
    });

    for (const { create } of upserts) {
      expect(create).toMatchObject({ title: '', company: '', url: '' });
    }
  });

  it('reuses the posting for the same user and text, never for another user', () => {
    const mine = manualPostingExternalId(USER, TEXT);

    expect(manualPostingExternalId(USER, TEXT)).toBe(mine);
    expect(manualPostingExternalId(USER, `${TEXT} More.`)).not.toBe(mine);
    expect(manualPostingExternalId(OTHER, TEXT)).not.toBe(mine);
    expect(mine).toMatch(/^[0-9a-f]{64}$/);
  });

  it("saves it in the user's own job states (kept when already saved), then scores it as a card", async () => {
    const answer = await service.score(USER, { description: TEXT });
    const postingId = postingIdOf(TEXT);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const [sql, ...values] = prisma.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const text = sql.join('?').replace(/\s+/g, ' ');
    expect(text).toContain('INSERT INTO "user_content"."user_job_states"');
    expect(text).toContain('ON CONFLICT (auth0_user_id, posting_id) DO UPDATE');
    expect(text).toContain(
      'saved_at = COALESCE(s.saved_at, EXCLUDED.saved_at)',
    );
    expect(text).toContain('RETURNING (s.xmax = 0) AS inserted');
    expect(values).toEqual(expect.arrayContaining([USER, postingId]));

    // The card's Score: free scores, reservation and storage are its own.
    expect(matchRuns.scoreCard).toHaveBeenCalledWith(USER, postingId);
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      matchRuns.scoreCard.mock.invocationCallOrder[0],
    );
    expect(answer).toEqual({
      postingId,
      scoring: 'queued',
      run: { id: 'run-1' },
    });
  });

  it.each([
    [
      'no account row',
      () => prisma.appUser.findUnique.mockResolvedValue(null),
      HttpStatus.NOT_FOUND,
      'ACCOUNT_NOT_FOUND',
    ],
    [
      'an empty profile',
      () => userState.countFilledSections.mockResolvedValue(0),
      HttpStatus.UNPROCESSABLE_ENTITY,
      'PROFILE_EMPTY',
    ],
  ])(
    'refuses %s before writing anything',
    async (
      _what: string,
      arrange: () => void,
      status: number,
      code: string,
    ) => {
      arrange();

      const error = await rejection(service.score(USER, { description: TEXT }));

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(status);
      expect(error.getResponse()).toMatchObject({ code });
      expect(prisma.jobPosting.upsert).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(matchRuns.scoreCard).not.toHaveBeenCalled();
    },
  );

  it(`refuses a new text with 409 MANUAL_POSTINGS_LIMIT once the user keeps ${MAX_MANUAL_POSTINGS} pasted jobs`, async () => {
    prisma.userJobState.count
      .mockResolvedValueOnce(MAX_MANUAL_POSTINGS)
      .mockResolvedValueOnce(0);

    const error = await rejection(service.score(USER, { description: TEXT }));

    expect(error.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(error.getResponse()).toMatchObject({
      code: 'MANUAL_POSTINGS_LIMIT',
      details: { maxPostings: MAX_MANUAL_POSTINGS },
    });
    expect(prisma.userJobState.count).toHaveBeenNthCalledWith(1, {
      where: { auth0_user_id: USER, posting: { source: 'manual' } },
    });
    expect(prisma.userJobState.count).toHaveBeenNthCalledWith(2, {
      where: {
        auth0_user_id: USER,
        posting: {
          source: 'manual',
          external_id: manualPostingExternalId(USER, TEXT),
        },
      },
    });
    expect(prisma.jobPosting.upsert).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('lets a text the user pasted before through at the cap: it reuses its posting', async () => {
    prisma.userJobState.count
      .mockResolvedValueOnce(MAX_MANUAL_POSTINGS)
      .mockResolvedValueOnce(1);

    await service.score(USER, { description: TEXT });

    expect(matchRuns.scoreCard).toHaveBeenCalledTimes(1);
  });

  describe('a text the user pasted and scored before', () => {
    /** The state row of the posting, with a score made from the current posting, scorer and profile. */
    const scoredState = {
      match_score: {
        version: MATCH_SCORE_VERSION,
        model: 'fast-model',
        overall: 80,
        requirements: [],
        experience: null,
        role: null,
        summary: 'A strong fit.',
      },
      match_scored_at: new Date('2026-10-20T12:00:00.000Z'),
      match_profile_fingerprint: 'fp-1',
      match_content_hash: 'hash-1',
      match_scorer_version: MATCH_SCORER_VERSION,
      custom_description: null,
      posting: {
        title: '',
        company: '',
        content_hash: 'hash-1',
        source: 'manual',
        external_id: manualPostingExternalId(USER, TEXT),
      },
    };

    beforeEach(() => {
      prisma.$queryRaw.mockResolvedValue([{ inserted: false }]);
    });

    it('answers its current score without queueing or charging another', async () => {
      prisma.userJobState.findUnique.mockResolvedValue(scoredState);
      const postingId = postingIdOf(TEXT);

      const answer = await service.score(USER, { description: TEXT });

      expect(answer).toEqual({ postingId, scoring: null, run: null });
      expect(matchRuns.scoreCard).not.toHaveBeenCalled();
      expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: USER,
              posting_id: postingId,
            },
          },
        }),
      );
      expect(fingerprints.compute).toHaveBeenCalledWith(USER);
    });

    it('hashes a pasted posting with a custom description as the worker does, so it is not outdated', async () => {
      const custom = `${TEXT} Extra detail the user added.`;
      const { posting } = scoredState;
      prisma.userJobState.findUnique.mockResolvedValue({
        ...scoredState,
        custom_description: custom,
        // What the match worker records: the hash of the full posting row.
        match_content_hash: contentHashForUser(
          { ...posting, description: TEXT } as JobPosting,
          custom,
        ),
      });

      const answer = await service.score(USER, { description: TEXT });

      expect(answer).toEqual({
        postingId: postingIdOf(TEXT),
        scoring: null,
        run: null,
      });
      expect(matchRuns.scoreCard).not.toHaveBeenCalled();
      // The columns the hash of a pasted posting keys on are read.
      expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            posting: {
              select: expect.objectContaining({
                source: true,
                external_id: true,
              }) as unknown,
            },
          }) as unknown,
        }),
      );
    });

    it.each([
      ['the profile changed since', { match_profile_fingerprint: 'fp-0' }],
      ['an earlier scorer made it', { match_scorer_version: 1 }],
      [
        'the posting changed since (another title)',
        { match_content_hash: 'hash-0' },
      ],
    ])(
      'scores it again when %s',
      async (_why: string, overrides: Partial<typeof scoredState>) => {
        prisma.userJobState.findUnique.mockResolvedValue({
          ...scoredState,
          ...overrides,
        });

        const answer = await service.score(USER, { description: TEXT });

        expect(matchRuns.scoreCard).toHaveBeenCalledWith(
          USER,
          postingIdOf(TEXT),
        );
        expect(answer.run).toEqual({ id: 'run-1' });
      },
    );

    it('scores it when it has no score yet', async () => {
      await service.score(USER, { description: TEXT });

      expect(matchRuns.scoreCard).toHaveBeenCalledTimes(1);
      expect(fingerprints.compute).not.toHaveBeenCalled();
    });
  });

  it('never reads a score for a posting this paste just saved', async () => {
    await service.score(USER, { description: TEXT });

    expect(prisma.userJobState.findUnique).not.toHaveBeenCalled();
    expect(matchRuns.scoreCard).toHaveBeenCalledTimes(1);
  });

  it.each([
    [HttpStatus.PAYMENT_REQUIRED, 'Payment required'],
    [HttpStatus.CONFLICT, 'MATCH_QUEUE_FULL'],
    [HttpStatus.UNPROCESSABLE_ENTITY, 'PROFILE_EMPTY'],
  ])(
    'deletes the state row and posting it wrote when the score is refused with %i',
    async (status: number, message: string) => {
      const refusal = new HttpException(message, status);
      matchRuns.scoreCard.mockRejectedValueOnce(refusal);
      const postingId = postingIdOf(TEXT);

      await expect(service.score(USER, { description: TEXT })).rejects.toBe(
        refusal,
      );
      expect(prisma.userJobState.deleteMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, posting_id: postingId },
      });
      expect(prisma.jobPosting.deleteMany).toHaveBeenCalledWith({
        where: { id: postingId, source: 'manual', user_states: { none: {} } },
      });
    },
  );

  it('keeps a posting the user had pasted before when the score is refused', async () => {
    prisma.$queryRaw.mockResolvedValue([{ inserted: false }]);
    const refusal = new HttpException('Payment required', 402);
    matchRuns.scoreCard.mockRejectedValueOnce(refusal);

    await expect(service.score(USER, { description: TEXT })).rejects.toBe(
      refusal,
    );
    expect(upserts).toHaveLength(1);
    expect(prisma.userJobState.deleteMany).not.toHaveBeenCalled();
    expect(prisma.jobPosting.deleteMany).not.toHaveBeenCalled();
  });

  it('keeps the rows on an unexpected error, and still answers the refusal when the delete fails', async () => {
    const crash = new Error('connection reset');
    matchRuns.scoreCard.mockRejectedValueOnce(crash);

    await expect(service.score(USER, { description: TEXT })).rejects.toBe(
      crash,
    );
    expect(prisma.userJobState.deleteMany).not.toHaveBeenCalled();

    const refusal = new HttpException('Payment required', 402);
    matchRuns.scoreCard.mockRejectedValueOnce(refusal);
    prisma.userJobState.deleteMany.mockRejectedValueOnce(new Error('db down'));

    await expect(service.score(USER, { description: TEXT })).rejects.toBe(
      refusal,
    );
    expect(logger.warn).toHaveBeenCalledWith({
      message: expect.stringContaining('db down') as unknown,
      stack: expect.stringContaining('db down') as unknown,
    });
    expect(prisma.jobPosting.deleteMany).not.toHaveBeenCalled();
  });
});
