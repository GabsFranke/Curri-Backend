import { HttpException } from '@nestjs/common';
import { JobsUserSettings, SavedJobSearch } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { SearchDraftService } from '../draft/search-draft.service';
import {
  MAX_SAVED_SEARCHES,
  SavedSearchesService,
  toSavedJobSearchDto,
} from './saved-searches.service';

const USER = 'auth0|user-a';
const SEARCH_ID = '7f1c2a9e-0000-4000-8000-000000000001';

function row(overrides: Partial<SavedJobSearch> = {}): SavedJobSearch {
  return {
    id: SEARCH_ID,
    auth0_user_id: USER,
    name: 'Remote React',
    queries: ['react developer remote'],
    filters: { remote: true },
    sort: null,
    locations: [],
    ai_query_keys: [],
    created_at: new Date('2026-10-01T10:00:00.000Z'),
    updated_at: new Date('2026-10-02T10:00:00.000Z'),
    ...overrides,
  };
}

function settings(overrides: Partial<JobsUserSettings> = {}): JobsUserSettings {
  return {
    auth0_user_id: USER,
    draft_queries: ['react developer', 'ui engineer typescript'],
    draft_filters: { remote: true, salaryMin: 90000 },
    draft_sort: 'match',
    draft_locations: ['AR'],
    ai_query_keys: ['ui engineer typescript'],
    ai_query_reasons: {},
    suggest_started_at: null,
    auto_score: true,
    auto_score_limit_cents: 100,
    score_settings_updated_at: null,
    created_at: new Date('2026-10-01T10:00:00.000Z'),
    updated_at: new Date('2026-10-02T10:00:00.000Z'),
    ...overrides,
  };
}

function createPrisma() {
  return {
    jobsUserSettings: {
      findUnique: jest.fn().mockResolvedValue(settings()),
    },
    savedJobSearch: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      // Echoes the create branch back as the stored row.
      upsert: jest
        .fn()
        .mockImplementation(({ create }: { create: Partial<SavedJobSearch> }) =>
          Promise.resolve(row(create)),
        ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

/** The status and body of a thrown jobs domain error. */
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
  let searchDraft: { applySearch: jest.Mock };
  let service: SavedSearchesService;

  beforeEach(() => {
    prisma = createPrisma();
    searchDraft = { applySearch: jest.fn().mockResolvedValue({ queries: [] }) };
    service = new SavedSearchesService(
      prisma as unknown as PrismaService,
      searchDraft as unknown as SearchDraftService,
    );
  });

  describe('list', () => {
    it("returns the caller's searches, most recently updated first, in camelCase", async () => {
      prisma.savedJobSearch.findMany.mockResolvedValue([
        row({
          sort: 'posted',
          locations: ['AR', 'BR'],
          ai_query_keys: ['react developer remote'],
        }),
      ]);

      const result = await service.list(USER);

      expect(prisma.savedJobSearch.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        orderBy: { updated_at: 'desc' },
      });
      expect(result).toEqual([
        {
          id: SEARCH_ID,
          name: 'Remote React',
          queries: ['react developer remote'],
          filters: { remote: true },
          sort: 'posted',
          locations: ['AR', 'BR'],
          aiQueryKeys: ['react developer remote'],
          createdAt: '2026-10-01T10:00:00.000Z',
          updatedAt: '2026-10-02T10:00:00.000Z',
        },
      ]);
    });
  });

  describe('upsertByName', () => {
    const snapshot = {
      queries: ['react developer', 'ui engineer typescript'],
      filters: { remote: true, salaryMin: 90000 },
      sort: 'match',
      locations: ['AR'],
      ai_query_keys: ['ui engineer typescript'],
    };

    it('snapshots the server draft: queries, filters, sort, Locations and AI keys', async () => {
      const result = await service.upsertByName(USER, 'Remote React');

      expect(prisma.jobsUserSettings.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
      });
      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledWith({
        where: {
          auth0_user_id_name: { auth0_user_id: USER, name: 'Remote React' },
        },
        create: { auth0_user_id: USER, name: 'Remote React', ...snapshot },
        update: snapshot,
      });
      expect(result).toEqual(
        expect.objectContaining({
          name: 'Remote React',
          queries: ['react developer', 'ui engineer typescript'],
          filters: { remote: true, salaryMin: 90000 },
          sort: 'match',
          locations: ['AR'],
          aiQueryKeys: ['ui engineer typescript'],
        }),
      );
    });

    it.each([
      ['no draft row', null],
      ['a draft with no queries', settings({ draft_queries: [] })],
    ])('returns 400 DRAFT_EMPTY for %s', async (_label, draftRow) => {
      prisma.jobsUserSettings.findUnique.mockResolvedValue(draftRow);

      const { status, body } = await errorBody(
        service.upsertByName(USER, 'Empty'),
      );

      expect(status).toBe(400);
      expect(body).toEqual(expect.objectContaining({ code: 'DRAFT_EMPTY' }));
      expect(prisma.savedJobSearch.upsert).not.toHaveBeenCalled();
    });

    it('overwrites an existing name without checking the limit, even at the limit', async () => {
      prisma.savedJobSearch.findUnique.mockResolvedValue({ id: SEARCH_ID });
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES);

      await service.upsertByName(USER, 'Remote React');

      expect(prisma.savedJobSearch.count).not.toHaveBeenCalled();
      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: snapshot }),
      );
    });

    it('allows the 20th search', async () => {
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES - 1);

      await service.upsertByName(USER, 'n20');

      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledTimes(1);
    });

    it('rejects the 21st search with 409 SAVED_SEARCHES_LIMIT', async () => {
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES);

      const { status, body } = await errorBody(
        service.upsertByName(USER, 'n21'),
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

  describe('apply', () => {
    it('copies the saved search, AI keys included, into the draft and returns it', async () => {
      prisma.savedJobSearch.findFirst.mockResolvedValue(
        row({
          queries: ['react developer', 'ui engineer typescript'],
          sort: 'posted',
          locations: ['BR'],
          ai_query_keys: ['ui engineer typescript'],
        }),
      );
      const draft = { queries: ['react developer', 'ui engineer typescript'] };
      searchDraft.applySearch.mockResolvedValue(draft);

      await expect(service.apply(USER, SEARCH_ID)).resolves.toBe(draft);

      expect(prisma.savedJobSearch.findFirst).toHaveBeenCalledWith({
        where: { id: SEARCH_ID, auth0_user_id: USER },
      });
      expect(searchDraft.applySearch).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          queries: ['react developer', 'ui engineer typescript'],
          filters: { remote: true },
          sort: 'posted',
          locations: ['BR'],
          aiQueryKeys: ['ui engineer typescript'],
        }),
      );
    });

    it("returns 404 SAVED_SEARCH_NOT_FOUND for a missing or another user's id", async () => {
      const { status, body } = await errorBody(
        service.apply(USER, 'someone-elses-id'),
      );

      expect(status).toBe(404);
      expect(body).toEqual(
        expect.objectContaining({ code: 'SAVED_SEARCH_NOT_FOUND' }),
      );
      expect(searchDraft.applySearch).not.toHaveBeenCalled();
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
    it('degrades malformed JSON columns and an unknown sort to empty values', () => {
      const dto = toSavedJobSearchDto(
        row({
          queries: { not: 'an array' },
          filters: ['not', 'an', 'object'],
          sort: 'newest',
          locations: { AR: true },
          ai_query_keys: 'x',
        }),
      );

      expect(dto.queries).toEqual([]);
      expect(dto.filters).toBeNull();
      expect(dto.sort).toBeNull();
      expect(dto.locations).toEqual([]);
      expect(dto.aiQueryKeys).toEqual([]);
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
