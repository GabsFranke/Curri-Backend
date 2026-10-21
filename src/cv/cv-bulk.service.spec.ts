import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Result } from '../common/types/result.type';
import { CV_BULK_DELETE_CONCURRENCY, CvBulkService } from './cv-bulk.service';
import type { BulkCvActionDto } from './dto/cv.dto';

const USER = 'auth0|user-1';
const OWN_A = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const OWN_B = '1c5a8d2f-3b4e-4f60-9bac-1d2e3f4a5b6c';
const FOREIGN = '9c4f5061-7d8e-4f90-a012-c3d4e5f6a7b8';

function build(owned: string[] = [OWN_A, OWN_B]) {
  const prisma = {
    cvMetadata: {
      findMany: jest.fn(() => Promise.resolve(owned.map((id) => ({ id })))),
    },
    // Every owned CV found by the UPDATE, unless a test says otherwise.
    $queryRaw: jest.fn(() =>
      Promise.resolve(
        owned.map((id): { id: string; has_tags?: boolean } => ({ id })),
      ),
    ),
  };
  const cvService = {
    deleteCv: jest.fn(
      (_user: string, _id: string): Promise<Result<void, Error>> =>
        Promise.resolve({ success: true, data: undefined }),
    ),
  };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new CvBulkService(
    prisma as never,
    cvService as never,
    logger as never,
  );
  return { service, prisma, cvService, logger };
}

/** The SQL text (whitespace collapsed) and bound values of a raw call. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  return { text: strings.join('?').replace(/\s+/g, ' '), values };
}

async function apply(
  service: CvBulkService,
  dto: BulkCvActionDto,
): Promise<{ succeeded: string[]; failed: { id: string; reason: string }[] }> {
  const result = await service.applyBulkAction(USER, dto);
  if (!result.success) {
    throw result.error;
  }
  return result.data;
}

describe('CvBulkService', () => {
  it("checks ownership with one query, and fails another user's ids as not_found", async () => {
    const { service, prisma } = build([OWN_A]);

    const result = await apply(service, {
      action: 'favorite',
      ids: [FOREIGN, OWN_A],
    });

    expect(prisma.cvMetadata.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.cvMetadata.findMany).toHaveBeenCalledWith({
      where: { id: { in: [FOREIGN, OWN_A] }, auth0_user_id: USER },
      select: { id: true },
    });
    expect(result).toEqual({
      succeeded: [OWN_A],
      failed: [{ id: FOREIGN, reason: 'not_found' }],
    });
    expect(sqlOf(prisma.$queryRaw.mock.calls[0]).values).toEqual([
      true,
      [OWN_A],
      USER,
    ]);
  });

  it("writes nothing when no id is the caller's", async () => {
    const { service, prisma, cvService } = build([]);

    const result = await apply(service, { action: 'delete', ids: [FOREIGN] });

    expect(result).toEqual({
      succeeded: [],
      failed: [{ id: FOREIGN, reason: 'not_found' }],
    });
    expect(cvService.deleteCv).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('archives the CVs not archived yet, keeping their status, and not updated_at', async () => {
    const { service, prisma } = build();

    const result = await apply(service, {
      action: 'archive',
      ids: [OWN_B, OWN_A],
    });

    expect(result).toEqual({ succeeded: [OWN_B, OWN_A], failed: [] });
    const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(text).toContain(
      "SET status_before_archive = CASE WHEN status = 'ARCHIVED' THEN status_before_archive ELSE status END, status = 'ARCHIVED'",
    );
    expect(text).toContain(
      'WHERE id = ANY(?::text[]) AND auth0_user_id = ? RETURNING id',
    );
    expect(text).not.toContain('updated_at');
    expect(values).toEqual([[OWN_B, OWN_A], USER]);
  });

  it('restores archived CVs to their kept status, DRAFT without one', async () => {
    const { service, prisma } = build();

    const result = await apply(service, {
      action: 'restore',
      ids: [OWN_A, OWN_B],
    });

    expect(result.succeeded).toEqual([OWN_A, OWN_B]);
    const { text } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(text).toContain(
      "SET status = CASE WHEN status = 'ARCHIVED' THEN COALESCE(status_before_archive, 'DRAFT') ELSE status END",
    );
    expect(text).toContain(
      "status_before_archive = CASE WHEN status = 'ARCHIVED' THEN NULL ELSE status_before_archive END",
    );
    expect(text).toContain('RETURNING id');
    expect(text).not.toContain('updated_at');
  });

  it.each([
    ['favorite', true],
    ['unfavorite', false],
  ] as const)('%s sets is_favorite to %p', async (action, favorite) => {
    const { service, prisma } = build();

    const result = await apply(service, { action, ids: [OWN_A, OWN_B] });

    expect(result.succeeded).toEqual([OWN_A, OWN_B]);
    const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(text).toContain('SET is_favorite = ?');
    expect(text).toContain('RETURNING id');
    expect(text).not.toContain('updated_at');
    expect(values).toEqual([favorite, [OWN_A, OWN_B], USER]);
  });

  it('adds the new tags once, and fails the CVs over the cap as tag_limit', async () => {
    const { service, prisma } = build();
    prisma.$queryRaw.mockResolvedValueOnce([
      { id: OWN_A, has_tags: false },
      { id: OWN_B, has_tags: true },
    ]);

    const result = await apply(service, {
      action: 'add_tags',
      ids: [OWN_A, OWN_B],
      tags: ['backend', 'remote', 'backend'],
    });

    expect(result).toEqual({
      succeeded: [OWN_B],
      failed: [{ id: OWN_A, reason: 'tag_limit' }],
    });
    const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(text).toContain(
      "<= GREATEST(cardinality(COALESCE(c.tags, '{}')), ?)",
    );
    expect(text).toContain('ELSE c.tags END');
    expect(text).toContain(
      "RETURNING c.id, COALESCE(c.tags, '{}') @> ?::text[] AS has_tags",
    );
    expect(text).not.toContain('updated_at');
    expect(values).toEqual([
      ['backend', 'remote'],
      30,
      ['backend', 'remote'],
      [OWN_A, OWN_B],
      USER,
      ['backend', 'remote'],
    ]);
  });

  it('removes the tags from the CVs that have them', async () => {
    const { service, prisma } = build();

    const result = await apply(service, {
      action: 'remove_tags',
      ids: [OWN_A, OWN_B],
      tags: ['remote'],
    });

    expect(result.succeeded).toEqual([OWN_A, OWN_B]);
    const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(text).toContain('SET tags = CASE WHEN c.tags && ?::text[]');
    expect(text).toContain('WHERE n.t <> ALL (?::text[])');
    expect(text).toContain('RETURNING c.id');
    expect(text).not.toContain('updated_at');
    expect(values).toEqual([['remote'], ['remote'], [OWN_A, OWN_B], USER]);
  });

  it.each([
    ['archive', undefined],
    ['restore', undefined],
    ['favorite', undefined],
    ['remove_tags', ['remote']],
    ['add_tags', ['remote']],
  ] as const)(
    '%s fails a CV deleted after the ownership query as not_found',
    async (action, tags) => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce([{ id: OWN_B, has_tags: true }]);

      const result = await apply(service, {
        action,
        ids: [OWN_A, OWN_B],
        ...(tags && { tags: [...tags] }),
      });

      expect(result).toEqual({
        succeeded: [OWN_B],
        failed: [{ id: OWN_A, reason: 'not_found' }],
      });
    },
  );

  it('fails every owned CV as error when the statement fails', async () => {
    const { service, prisma, logger } = build([OWN_A]);
    prisma.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

    const result = await apply(service, {
      action: 'archive',
      ids: [OWN_A, FOREIGN],
    });

    expect(result).toEqual({
      succeeded: [],
      failed: [
        { id: OWN_A, reason: 'error' },
        { id: FOREIGN, reason: 'not_found' },
      ],
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('connection lost'),
      expect.any(String),
    );
  });

  it('fails as a whole with a 500 when the ownership query fails', async () => {
    const { service, prisma } = build();
    prisma.cvMetadata.findMany.mockRejectedValueOnce(new Error('down'));

    const result = await service.applyBulkAction(USER, {
      action: 'favorite',
      ids: [OWN_A],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(InternalServerErrorException);
    }
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  describe('delete', () => {
    it('deletes each owned CV through deleteCv and maps its Result', async () => {
      const { service, cvService } = build([OWN_A, OWN_B, FOREIGN]);
      const results: Record<string, Result<void, Error>> = {
        [OWN_A]: { success: true, data: undefined },
        [OWN_B]: { success: false, error: new NotFoundException('gone') },
        [FOREIGN]: {
          success: false,
          error: new InternalServerErrorException('storage'),
        },
      };
      cvService.deleteCv.mockImplementation((_user, id) =>
        Promise.resolve(results[id]),
      );

      const result = await apply(service, {
        action: 'delete',
        ids: [OWN_A, OWN_B, FOREIGN],
      });

      expect(cvService.deleteCv).toHaveBeenCalledTimes(3);
      expect(cvService.deleteCv).toHaveBeenCalledWith(USER, OWN_A);
      expect(result).toEqual({
        succeeded: [OWN_A],
        failed: [
          { id: OWN_B, reason: 'not_found' },
          { id: FOREIGN, reason: 'error' },
        ],
      });
    });

    it(`deletes at most ${CV_BULK_DELETE_CONCURRENCY} CVs at once`, async () => {
      const ids = Array.from(
        { length: 12 },
        (_v, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      );
      const { service, cvService } = build(ids);
      let inFlight = 0;
      let peak = 0;
      cvService.deleteCv.mockImplementation(async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        inFlight--;
        return { success: true as const, data: undefined };
      });

      const result = await apply(service, { action: 'delete', ids });

      expect(result.succeeded).toEqual(ids);
      expect(cvService.deleteCv).toHaveBeenCalledTimes(12);
      expect(peak).toBe(CV_BULK_DELETE_CONCURRENCY);
    });
  });
});
