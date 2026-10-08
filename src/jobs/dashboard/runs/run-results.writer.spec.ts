import type { Prisma } from '@prisma/client';
import type { JobMatchScore } from '../../shared/matching/matching.types';
import { RunResultsWriter } from './run-results.writer';

const USER = 'auth0|writer';

describe('RunResultsWriter', () => {
  let tx: {
    userJobState: Record<'findMany' | 'createMany' | 'updateMany', jest.Mock>;
  };
  const writer = new RunResultsWriter();
  const asTx = () => tx as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    tx = {
      userJobState: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest
          .fn()
          .mockImplementation(({ data }: { data: unknown[] }) =>
            Promise.resolve({ count: data.length }),
          ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
  });

  describe('recordSearchResults', () => {
    const foundAt = new Date('2026-10-08T10:00:00Z');

    it('adds new postings with the run timestamp and rank, and counts them', async () => {
      const added = await writer.recordSearchResults(
        asTx(),
        USER,
        'run-1',
        ['p1', 'p2'],
        foundAt,
      );

      expect(added).toBe(2);
      expect(tx.userJobState.createMany).toHaveBeenCalledWith({
        data: [
          {
            auth0_user_id: USER,
            posting_id: 'p1',
            first_found_at: foundAt,
            last_found_at: foundAt,
            last_run_id: 'run-1',
            relevance_rank: 0,
          },
          {
            auth0_user_id: USER,
            posting_id: 'p2',
            first_found_at: foundAt,
            last_found_at: foundAt,
            last_run_id: 'run-1',
            relevance_rank: 1,
          },
        ],
        skipDuplicates: true,
      });
      expect(tx.userJobState.updateMany).not.toHaveBeenCalled();
    });

    it('moves known postings to this run without touching first_found_at or user state', async () => {
      tx.userJobState.findMany.mockResolvedValue([{ posting_id: 'old' }]);

      const added = await writer.recordSearchResults(
        asTx(),
        USER,
        'run-2',
        ['new', 'old'],
        foundAt,
      );

      expect(added).toBe(1);
      expect(tx.userJobState.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ posting_id: 'new', relevance_rank: 0 }),
        ],
        skipDuplicates: true,
      });
      expect(tx.userJobState.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.userJobState.updateMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, posting_id: 'old' },
        data: {
          last_found_at: foundAt,
          last_run_id: 'run-2',
          relevance_rank: 1,
        },
      });
    });

    it('writes nothing for an empty run', async () => {
      await expect(
        writer.recordSearchResults(asTx(), USER, 'run-3', [], foundAt),
      ).resolves.toBe(0);
      expect(tx.userJobState.findMany).not.toHaveBeenCalled();
      expect(tx.userJobState.createMany).not.toHaveBeenCalled();
    });
  });

  describe('writeScore', () => {
    it('stores the rounded overall, its tier, the score and what it was computed from', async () => {
      const scoredAt = new Date('2026-10-08T11:00:00Z');
      const score = {
        jobId: 'ext-1',
        source: 'fixture',
        jobTitle: 'Engineer',
        company: 'Acme',
        overall: 79.6,
        mustHaveSkills: 80,
        niceToHaveSkills: 50,
        experience: 100,
        domain: 70,
        roleFit: 60,
        matchedMustHaveSkills: ['React'],
        missingMustHaveSkills: [],
        matchedNiceToHaveSkills: [],
        missingNiceToHaveSkills: ['Go'],
        fitInsight: 'Good fit.',
      } as JobMatchScore;

      await writer.writeScore(asTx(), USER, 'p1', score, {
        fingerprint: 'fp',
        contentHash: 'hash',
        scoredAt,
      });

      expect(tx.userJobState.updateMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, posting_id: 'p1' },
        data: {
          match_overall: 80,
          match_tier: 'strong',
          match_score: expect.objectContaining({
            overall: 79.6,
            fitInsight: 'Good fit.',
          }),
          match_scored_at: scoredAt,
          match_profile_fingerprint: 'fp',
          match_content_hash: 'hash',
        },
      });
    });
  });
});
