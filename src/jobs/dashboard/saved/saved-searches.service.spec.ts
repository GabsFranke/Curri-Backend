import { HttpException } from '@nestjs/common';
import { Prisma, SavedJobSearch } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  MAX_SAVED_SEARCHES,
  SavedSearchesService,
  toSavedJobSearchDto,
} from './saved-searches.service';

const USER = 'auth0|user-a';

function row(overrides: Partial<SavedJobSearch> = {}): SavedJobSearch {
  return {
    id: '7f1c2a9e-0000-4000-8000-000000000001',
    auth0_user_id: USER,
    name: 'Remote React',
    queries: ['react developer remote'],
    filters: { remote: true },
    sort: null,
    ai_query_keys: [],
    created_at: new Date('2026-10-01T10:00:00.000Z'),
    updated_at: new Date('2026-10-02T10:00:00.000Z'),
    ...overrides,
  };
}

function createPrisma() {
  return {
    savedJobSearch: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      // Echoes the create branch back as the stored row, as Postgres would
      // store `Prisma.DbNull` (SQL NULL).
      upsert: jest
        .fn()
        .mockImplementation(({ create }: { create: Record<string, unknown> }) =>
          Promise.resolve(
            row({
              ...(create as Partial<SavedJobSearch>),
              filters:
                create.filters === Prisma.DbNull
                  ? null
                  : (create.filters as Prisma.JsonValue),
            }),
          ),
        ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

/** The `message` object of a thrown jobs domain error. */
async function errorBody(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  return { status: http.getStatus(), body: http.getResponse() };
}

describe('SavedSearchesService', () => {
  let prisma: ReturnType<typeof createPrisma>;
  let service: SavedSearchesService;

  beforeEach(() => {
    prisma = createPrisma();
    service = new SavedSearchesService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it("returns the caller's searches, most recently updated first, in camelCase", async () => {
      prisma.savedJobSearch.findMany.mockResolvedValue([row()]);

      const result = await service.list(USER);

      expect(prisma.savedJobSearch.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        orderBy: { updated_at: 'desc' },
      });
      expect(result).toEqual([
        {
          id: '7f1c2a9e-0000-4000-8000-000000000001',
          name: 'Remote React',
          queries: ['react developer remote'],
          filters: { remote: true },
          sort: null,
          aiQueryKeys: [],
          createdAt: '2026-10-01T10:00:00.000Z',
          updatedAt: '2026-10-02T10:00:00.000Z',
        },
      ]);
    });
  });

  describe('upsertByName', () => {
    it('creates a new search with deduped queries and plain filters', async () => {
      const result = await service.upsertByName(USER, {
        name: 'Remote React',
        queries: ['React  Developer', 'react developer', 'frontend engineer'],
        filters: { remote: true, sources: ['fixture'], matchTier: 'strong' },
      });

      const where = {
        auth0_user_id_name: { auth0_user_id: USER, name: 'Remote React' },
      };
      expect(prisma.savedJobSearch.count).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
      });
      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledWith({
        where,
        create: {
          auth0_user_id: USER,
          name: 'Remote React',
          queries: ['React Developer', 'frontend engineer'],
          filters: { remote: true, sources: ['fixture'], matchTier: 'strong' },
        },
        update: {
          queries: ['React Developer', 'frontend engineer'],
          filters: { remote: true, sources: ['fixture'], matchTier: 'strong' },
        },
      });
      expect(result.queries).toEqual(['React Developer', 'frontend engineer']);
    });

    it('stores DbNull filters when none are sent and returns filters: null', async () => {
      const result = await service.upsertByName(USER, {
        name: 'No filters',
        queries: ['react developer'],
      });

      const call = prisma.savedJobSearch.upsert.mock.calls[0][0];
      expect(call.create.filters).toBe(Prisma.DbNull);
      expect(call.update.filters).toBe(Prisma.DbNull);
      expect(result.filters).toBeNull();
    });

    it('overwrites an existing name without checking the limit, even at the limit', async () => {
      prisma.savedJobSearch.findUnique.mockResolvedValue({ id: 'existing' });
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES);

      await service.upsertByName(USER, {
        name: 'Remote React',
        queries: ['vue developer'],
      });

      expect(prisma.savedJobSearch.count).not.toHaveBeenCalled();
      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { queries: ['vue developer'], filters: Prisma.DbNull },
        }),
      );
    });

    it('allows the 20th search', async () => {
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES - 1);

      await service.upsertByName(USER, { name: 'n20', queries: ['react'] });

      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledTimes(1);
    });

    it('rejects the 21st search with 409 SAVED_SEARCHES_LIMIT', async () => {
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES);

      const { status, body } = await errorBody(
        service.upsertByName(USER, { name: 'n21', queries: ['react'] }),
      );

      expect(status).toBe(409);
      expect(body).toEqual(
        expect.objectContaining({
          code: 'SAVED_SEARCHES_LIMIT',
          details: { maxSavedSearches: 20 },
        }),
      );
      expect(prisma.savedJobSearch.upsert).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it("deletes only the caller's row", async () => {
      await service.delete(USER, 'search-1');

      expect(prisma.savedJobSearch.deleteMany).toHaveBeenCalledWith({
        where: { id: 'search-1', auth0_user_id: USER },
      });
    });

    it("returns 404 SAVED_SEARCH_NOT_FOUND for a missing or another user's id", async () => {
      prisma.savedJobSearch.deleteMany.mockResolvedValue({ count: 0 });

      const { status, body } = await errorBody(
        service.delete(USER, 'someone-elses-id'),
      );

      expect(status).toBe(404);
      expect(body).toEqual(
        expect.objectContaining({ code: 'SAVED_SEARCH_NOT_FOUND' }),
      );
    });
  });

  describe('toSavedJobSearchDto', () => {
    it('degrades malformed JSON columns to empty values', () => {
      const dto = toSavedJobSearchDto(
        row({
          queries: { not: 'an array' },
          filters: ['not', 'an', 'object'],
        }),
      );

      expect(dto.queries).toEqual([]);
      expect(dto.filters).toBeNull();
    });

    it('keeps only well-typed filter fields', () => {
      const dto = toSavedJobSearchDto(
        row({
          queries: ['react', 42],
          filters: {
            remote: 'yes',
            salaryMin: 90000,
            sources: ['fixture', 7],
            matchTier: 'excellent',
          },
        }),
      );

      expect(dto.queries).toEqual(['react']);
      expect(dto.filters).toEqual({ salaryMin: 90000, sources: ['fixture'] });
    });
  });
});
