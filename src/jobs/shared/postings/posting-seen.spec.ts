import { boardSeenAt, postingSeenAt, seenSinceWhere } from './posting-seen';

const NOW = new Date('2026-10-16T12:00:00.000Z');
const SINCE = new Date('2026-10-02T12:00:00.000Z');

describe('posting-seen', () => {
  describe('seenSinceWhere', () => {
    it('is a search hit since the cutoff, or a listing on a board read since', () => {
      expect(seenSinceWhere(SINCE)).toEqual({
        OR: [
          { last_seen_at: { gte: SINCE } },
          {
            board_listings: {
              some: { board: { last_read_at: { gte: SINCE } } },
            },
          },
        ],
      });
    });
  });

  describe('boardSeenAt', () => {
    it('reads the newest board read per posting in one query, null reads left out', async () => {
      const read = new Date('2026-10-15T06:00:00.000Z');
      const db = {
        $queryRaw: jest
          .fn()
          .mockResolvedValue([{ posting_id: 'a', seen_at: read }]),
      };

      const seen = await boardSeenAt(db, ['a', 'b', 'a']);

      expect(seen).toEqual(new Map([['a', read]]));
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = db.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      const text = strings.join('$');
      expect(text).toContain('max(b.last_read_at)');
      expect(text).toContain('b.last_read_at IS NOT NULL');
      expect(text).toContain('GROUP BY l.posting_id');
      expect(values).toEqual([['a', 'b']]);
    });

    it('makes no query without ids', async () => {
      const db = { $queryRaw: jest.fn() };

      await expect(boardSeenAt(db, [])).resolves.toEqual(new Map());
      expect(db.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('postingSeenAt', () => {
    const lastSeen = new Date('2026-09-16T12:00:00.000Z');

    it('is the later of the search hit and the board read', () => {
      expect(postingSeenAt(lastSeen, NOW)).toEqual(NOW);
      expect(postingSeenAt(NOW, lastSeen)).toEqual(NOW);
    });

    it('is the search hit without a board read', () => {
      expect(postingSeenAt(lastSeen, undefined)).toEqual(lastSeen);
    });
  });
});
