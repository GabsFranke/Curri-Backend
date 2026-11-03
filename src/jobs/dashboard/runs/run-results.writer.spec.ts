import type { Prisma } from '@prisma/client';
import type { JobMatchScore } from '../../shared/matching/matching.types';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/match-judge.reply';
import { FEED_MAX_POSTINGS } from '../core/jobs-dashboard.constants';
import { RunResultsWriter } from './run-results.writer';

const USER = 'auth0|writer';

describe('RunResultsWriter', () => {
  let tx: {
    userJobState: Record<'findMany' | 'createMany' | 'updateMany', jest.Mock>;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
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
      $executeRaw: jest.fn().mockResolvedValue(1),
      // The posting lock: every id is stored.
      $queryRaw: jest
        .fn()
        .mockImplementation((_sql: unknown, ids: string[]) =>
          Promise.resolve(ids.map((id) => ({ id }))),
        ),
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
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('locks the postings and skips one no longer stored', async () => {
      tx.$queryRaw.mockResolvedValue([{ id: 'p1' }, { id: 'p3' }]);

      const added = await writer.recordSearchResults(
        asTx(),
        USER,
        'run-1',
        ['p3', 'p2', 'p1'],
        foundAt,
      );

      expect(added).toBe(2);
      const [strings, ids] = tx.$queryRaw.mock.calls[0] as [string[], string[]];
      expect(strings.join('?').replace(/\s+/g, ' ')).toContain(
        'ORDER BY id FOR KEY SHARE',
      );
      expect(ids).toEqual(['p3', 'p2', 'p1']);
      expect(tx.userJobState.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ posting_id: 'p3', relevance_rank: 0 }),
          expect.objectContaining({ posting_id: 'p1', relevance_rank: 1 }),
        ],
        skipDuplicates: true,
      });
    });

    it('moves every known posting to this run in one statement, without touching first_found_at or user state', async () => {
      tx.userJobState.findMany.mockResolvedValue([
        { posting_id: 'old-a' },
        { posting_id: 'old-b' },
      ]);

      const added = await writer.recordSearchResults(
        asTx(),
        USER,
        'run-2',
        ['old-a', 'new', 'old-b'],
        foundAt,
      );

      expect(added).toBe(1);
      expect(tx.userJobState.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ posting_id: 'new', relevance_rank: 1 }),
        ],
        skipDuplicates: true,
      });
      expect(tx.userJobState.updateMany).not.toHaveBeenCalled();
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      const [strings, ...params] = tx.$executeRaw.mock.calls[0] as [
        string[],
        ...unknown[],
      ];
      const sql = strings.join('?');
      expect(sql).toContain('UPDATE "user_content"."user_job_states"');
      expect(sql).toContain('unnest(?::text[], ?::int[])');
      expect(sql).toContain('last_found_at = ?');
      expect(sql).toContain('last_run_id = ?');
      expect(sql).not.toMatch(
        /first_found_at|seen_at|saved_at|hidden_at|applied_at|tailor/,
      );
      // The instant as an ISO string, which no session time zone shifts.
      expect(params).toEqual([
        foundAt.toISOString(),
        'run-2',
        ['old-a', 'old-b'],
        [0, 2],
        USER,
      ]);
    });

    describe('jobs merged from several providers', () => {
      type Held = 'hidden' | 'applied' | 'saved' | 'tailored' | 'scored';
      /** Feed rows the user has: posting id and what each one holds. */
      function userHas(rows: Array<[string, boolean | Held[]]>): void {
        tx.userJobState.findMany.mockImplementation(
          ({
            where,
            select,
          }: {
            where: { posting_id: { in: string[] } };
            select: { hidden_at?: boolean };
          }) =>
            Promise.resolve(
              rows
                .filter(([id]) => where.posting_id.in.includes(id))
                .map(([id, holds]) => {
                  const held = Array.isArray(holds)
                    ? holds
                    : holds
                      ? ['hidden']
                      : [];
                  const at = (what: Held) =>
                    held.includes(what) ? foundAt : null;
                  return select.hidden_at
                    ? {
                        posting_id: id,
                        hidden_at: at('hidden'),
                        applied_at: at('applied'),
                        saved_at: at('saved'),
                        tailored_cv_id: held.includes('tailored')
                          ? 'cv-1'
                          : null,
                        match_scored_at: at('scored'),
                      }
                    : { posting_id: id };
                }),
            ),
        );
      }

      it('prefers the copy holding the most for the user', async () => {
        userHas([
          ['kept', ['scored']],
          ['plain-copy', []],
          ['saved-copy', ['saved']],
          ['tailored-copy', ['tailored', 'scored']],
        ]);

        await writer.recordSearchResults(
          asTx(),
          USER,
          'run-7',
          ['kept'],
          foundAt,
          { kept: ['plain-copy', 'saved-copy', 'tailored-copy'] },
        );

        const [, ...params] = tx.$executeRaw.mock.calls[0] as unknown[];
        expect(params).toEqual([
          foundAt.toISOString(),
          'run-7',
          ['saved-copy'],
          [0],
          USER,
        ]);
      });

      it('prefers an applied copy over a saved one, and a plain row over none', async () => {
        userHas([
          ['saved-copy', ['saved']],
          ['applied-copy', ['applied']],
        ]);
        await writer.recordSearchResults(
          asTx(),
          USER,
          'run-8',
          ['kept'],
          foundAt,
          { kept: ['saved-copy', 'applied-copy'] },
        );
        const [, ...applied] = tx.$executeRaw.mock.calls[0] as unknown[];
        expect(applied[2]).toEqual(['applied-copy']);

        tx.$executeRaw.mockClear();
        userHas([['plain-copy', []]]);
        await writer.recordSearchResults(
          asTx(),
          USER,
          'run-9',
          ['kept'],
          foundAt,
          { kept: ['plain-copy'] },
        );
        const [, ...plain] = tx.$executeRaw.mock.calls[0] as unknown[];
        expect(plain[2]).toEqual(['plain-copy']);
      });

      it('records a job under the copy the user already has', async () => {
        userHas([['jobicy-copy', false]]);

        const added = await writer.recordSearchResults(
          asTx(),
          USER,
          'run-4',
          ['himalayas-kept', 'other'],
          foundAt,
          { 'himalayas-kept': ['jobicy-copy'] },
        );

        expect(added).toBe(1);
        expect(tx.userJobState.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({ posting_id: 'other', relevance_rank: 1 }),
          ],
          skipDuplicates: true,
        });
        const [, ...params] = tx.$executeRaw.mock.calls[0] as unknown[];
        expect(params).toEqual([
          foundAt.toISOString(),
          'run-4',
          ['jobicy-copy'],
          [0],
          USER,
        ]);
      });

      it('skips a job when the user hid any of its copies', async () => {
        userHas([
          ['kept', false],
          ['hidden-copy', true],
        ]);

        const added = await writer.recordSearchResults(
          asTx(),
          USER,
          'run-5',
          ['kept', 'other'],
          foundAt,
          { kept: ['hidden-copy'] },
        );

        expect(added).toBe(1);
        expect(tx.userJobState.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({ posting_id: 'other', relevance_rank: 0 }),
          ],
          skipDuplicates: true,
        });
        expect(tx.$executeRaw).not.toHaveBeenCalled();
      });

      it('records the kept posting when the user has none of the copies', async () => {
        userHas([]);

        const added = await writer.recordSearchResults(
          asTx(),
          USER,
          'run-6',
          ['kept'],
          foundAt,
          { kept: ['copy-a', 'copy-b'] },
        );

        expect(added).toBe(1);
        expect(tx.userJobState.createMany).toHaveBeenCalledWith({
          data: [expect.objectContaining({ posting_id: 'kept' })],
          skipDuplicates: true,
        });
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

  describe('pruneFeed', () => {
    it('deletes the rows beyond the newest FEED_MAX_POSTINGS that hold no user action or score', async () => {
      tx.$executeRaw.mockResolvedValue(4);

      await expect(writer.pruneFeed(asTx(), USER)).resolves.toBe(4);

      expect(FEED_MAX_POSTINGS).toBe(2000);
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      const [strings, ...params] = tx.$executeRaw.mock.calls[0] as [
        string[],
        ...unknown[],
      ];
      const sql = strings.join('?').replace(/\s+/g, ' ');
      expect(sql).toContain('DELETE FROM "user_content"."user_job_states"');
      expect(sql).toContain(
        'ORDER BY last_found_at DESC, relevance_rank ASC NULLS LAST, id ASC OFFSET ?',
      );
      for (const column of [
        'saved_at',
        'applied_at',
        'tailored_cv_id',
        'hidden_at',
        'match_score',
      ]) {
        expect(sql).toContain(`s.${column} IS NULL`);
      }
      expect(params).toEqual([USER, FEED_MAX_POSTINGS]);
    });
  });

  describe('writeScore', () => {
    const scoredAt = new Date('2026-10-08T11:00:00Z');
    const requirements: JobMatchScore['requirements'] = [
      { text: 'TypeScript', kind: 'must', met: true, evidence: 'Built APIs' },
      { text: 'Kafka', kind: 'nice', met: false, evidence: null },
    ];
    const experience: JobMatchScore['experience'] = {
      verdict: 'meets',
      note: 'Four years, as asked.',
      candidateYears: 4,
      candidateLevel: 'mid',
      requiredYears: 3,
      requiredLevel: 'mid',
    };
    const role: JobMatchScore['role'] = {
      verdict: 'match',
      note: 'Backend work, as before.',
      category: 'backend',
    };
    const score = (overrides: Partial<JobMatchScore> = {}): JobMatchScore => ({
      jobId: 'ext-1',
      source: 'fixture',
      jobTitle: 'Engineer',
      company: 'Acme',
      profileFingerprint: 'judged-fp',
      version: MATCH_SCORE_VERSION,
      model: 'fast-model',
      overall: 79.6,
      requirements,
      experience,
      role,
      summary: 'A strong fit for this backend role.',
      ...overrides,
    });
    const context = { contentHash: 'hash', scoredAt };

    it('stores the rounded overall, its tier, the judged score and what it was computed from', async () => {
      await expect(
        writer.writeScore(asTx(), USER, 'p1', score(), context),
      ).resolves.toBe(true);

      expect(tx.userJobState.updateMany).toHaveBeenCalledWith({
        // Never onto an excerpt whose pasted description was removed meanwhile.
        where: {
          auth0_user_id: USER,
          posting_id: 'p1',
          NOT: {
            custom_description: null,
            posting: { description_complete: false },
          },
        },
        data: {
          match_overall: 80,
          match_tier: 'strong',
          // The section 1 fields plus the model; no identity, no fingerprint.
          match_score: {
            version: MATCH_SCORE_VERSION,
            model: 'fast-model',
            overall: 79.6,
            requirements,
            experience,
            role,
            summary: 'A strong fit for this backend role.',
          },
          match_scored_at: scoredAt,
          // The fingerprint of the profile the judge read.
          match_profile_fingerprint: 'judged-fp',
          match_content_hash: 'hash',
          match_scorer_version: MATCH_SCORER_VERSION,
        },
      });
    });

    it('stores the 80/60 tiers', async () => {
      for (const overall of [59.4, 59.6, 79.4]) {
        await writer.writeScore(
          asTx(),
          USER,
          'p1',
          score({ overall }),
          context,
        );
      }

      expect(
        tx.userJobState.updateMany.mock.calls.map(
          ([{ data }]: [{ data: { match_tier: string } }]) => data.match_tier,
        ),
      ).toEqual(['weak', 'moderate', 'moderate']);
    });

    it('says when no row was written', async () => {
      tx.userJobState.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        writer.writeScore(asTx(), USER, 'p1', score(), context),
      ).resolves.toBe(false);
    });
  });
});
