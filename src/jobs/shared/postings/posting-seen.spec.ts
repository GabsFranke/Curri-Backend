import {
  boardSeenAt,
  postingSeenAt,
  seenSinceSql,
  seenSinceWhere,
  unseenSince,
} from './posting-seen';

const NOW = new Date('2026-10-16T12:00:00.000Z');
const SINCE = new Date('2026-10-02T12:00:00.000Z');

describe('posting-seen', () => {
  describe('unseenSince', () => {
    it('is 14 days before now', () => {
      expect(unseenSince(NOW)).toEqual(SINCE);
    });
  });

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

  describe('seenSinceSql', () => {
    it('probes the listings of the aliased posting once per row, the cutoff bound twice', () => {
      const sql = seenSinceSql('p', SINCE);
      const text = sql.text.replace(/\s+/g, ' ').trim();

      expect(text).toBe(
        `(p.last_seen_at >= ($1::timestamptz AT TIME ZONE 'UTC') OR EXISTS ( SELECT 1 FROM "user_content"."board_listings" seen_l JOIN "user_content"."company_boards" seen_b ON seen_b.id = seen_l.board_id WHERE seen_l.posting_id = p.id AND seen_b.last_read_at >= $2::timestamptz OFFSET 0 ))`,
      );
      expect(sql.values).toEqual([SINCE, SINCE]);
    });

    it('refuses an alias that is not a plain identifier', () => {
      expect(() => seenSinceSql('p; DROP TABLE x', SINCE)).toThrow(
        'Not a table alias: p; DROP TABLE x',
      );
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
