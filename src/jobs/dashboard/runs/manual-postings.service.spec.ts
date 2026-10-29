import type { JobPosting } from '@prisma/client';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import type { PostingData } from '../../shared/postings/posting.mapper';
import {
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
    jobPosting: { upsert: jest.Mock };
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
  };
  let matchRuns: { scoreCard: jest.Mock };
  let service: ManualPostingsService;

  beforeEach(() => {
    upserts = [];
    prisma = {
      jobPosting: {
        upsert: jest.fn((args: (typeof upserts)[number]) => {
          upserts.push(args);
          return Promise.resolve({
            id: `id-of-${args.create.external_id.slice(0, 8)}`,
            ...args.create,
          } as unknown as JobPosting);
        }),
      },
      $transaction: jest.fn((ops: Array<Promise<unknown>>) => Promise.all(ops)),
      $executeRaw: jest.fn().mockResolvedValue(1),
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
    const postings = new JobPostingsService(
      prisma as never,
      { debug: jest.fn(), warn: jest.fn() } as never,
      { toUsd: () => null } as never,
    );
    service = new ManualPostingsService(
      prisma as never,
      postings,
      matchRuns as unknown as MatchRunsService,
    );
  });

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
    const postingId = `id-of-${manualPostingExternalId(USER, TEXT).slice(0, 8)}`;

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const [sql, ...values] = prisma.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const text = sql.join('?').replace(/\s+/g, ' ');
    expect(text).toContain('INSERT INTO "user_content"."user_job_states"');
    expect(text).toContain('ON CONFLICT (auth0_user_id, posting_id) DO UPDATE');
    expect(text).toContain(
      'saved_at = COALESCE(s.saved_at, EXCLUDED.saved_at)',
    );
    expect(values).toEqual(expect.arrayContaining([USER, postingId]));

    // The card's Score: free scores, reservation and storage are its own.
    expect(matchRuns.scoreCard).toHaveBeenCalledWith(USER, postingId);
    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      matchRuns.scoreCard.mock.invocationCallOrder[0],
    );
    expect(answer).toEqual({
      postingId,
      scoring: 'queued',
      run: { id: 'run-1' },
    });
  });

  it('lets a scoring error through, the posting and its saved state kept for the next paste', async () => {
    const refusal = Object.assign(new Error('Payment required'), {
      status: 402,
    });
    matchRuns.scoreCard.mockRejectedValueOnce(refusal);

    await expect(service.score(USER, { description: TEXT })).rejects.toBe(
      refusal,
    );
    expect(upserts).toHaveLength(1);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
