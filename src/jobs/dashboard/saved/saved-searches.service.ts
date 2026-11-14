import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, SavedJobSearch } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  jsonStringArray,
  toCountryList,
  toSearchFiltersDto,
} from '../../dto/job.mappers';
import { jobsHttpError } from '../../dto/jobs-http-errors';
import { MAX_SEARCH_LOCATIONS, SearchDraftDto } from '../draft/dto/draft.dto';
import {
  SearchDraftService,
  toDraftFields,
  toFiltersJson,
} from '../draft/search-draft.service';
import { isFeedSort } from '../feed/dto/feed.dto';
import { SavedJobSearchDto } from './dto/saved-search.dto';

/** Most saved searches one user may keep (contract `SAVED_SEARCHES_LIMIT`). */
export const MAX_SAVED_SEARCHES = 20;

/**
 * Named snapshots of the search draft a user can copy back into it.
 *
 * Names are unique per user (`@@unique([auth0_user_id, name])`), and saving
 * under an existing name overwrites it. The limit is checked before an
 * insert, so two concurrent creates at 19 rows can both succeed; it is a
 * soft cap, which is enough for a UI quota.
 */
@Injectable()
export class SavedSearchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchDraft: SearchDraftService,
  ) {}

  /** The user's saved searches, most recently updated first. */
  async list(userId: string): Promise<SavedJobSearchDto[]> {
    const rows = await this.prisma.savedJobSearch.findMany({
      where: { auth0_user_id: userId },
      orderBy: { updated_at: 'desc' },
    });
    return rows.map(toSavedJobSearchDto);
  }

  /**
   * Saves a snapshot of the user's server-side draft (queries, filters,
   * sort, Locations and AI keys) under `name`, overwriting the user's search
   * of that name.
   *
   * @throws 400 `DRAFT_EMPTY` when the draft has no queries.
   * @throws 409 `SAVED_SEARCHES_LIMIT` when this would create the 21st.
   */
  async upsertByName(userId: string, name: string): Promise<SavedJobSearchDto> {
    const draft = toDraftFields(
      await this.prisma.jobsUserSettings.findUnique({
        where: { auth0_user_id: userId },
      }),
    );
    if (draft.queries.length === 0) {
      throw jobsHttpError(
        'DRAFT_EMPTY',
        HttpStatus.BAD_REQUEST,
        'Add at least one search query before saving the search.',
        undefined,
        { variant: 'save' },
      );
    }

    const where: Prisma.SavedJobSearchWhereUniqueInput = {
      auth0_user_id_name: { auth0_user_id: userId, name },
    };
    const existing = await this.prisma.savedJobSearch.findUnique({
      where,
      select: { id: true },
    });
    if (!existing) {
      const count = await this.prisma.savedJobSearch.count({
        where: { auth0_user_id: userId },
      });
      if (count >= MAX_SAVED_SEARCHES) {
        throw jobsHttpError(
          'SAVED_SEARCHES_LIMIT',
          HttpStatus.CONFLICT,
          `You can keep at most ${MAX_SAVED_SEARCHES} saved searches. Delete one to save another.`,
          { maxSavedSearches: MAX_SAVED_SEARCHES },
        );
      }
    }

    const snapshot = {
      queries: draft.queries,
      filters: toFiltersJson(draft.filters),
      sort: draft.sort,
      locations: draft.locations,
      ai_query_keys: draft.aiQueryKeys,
    };
    const row = await this.prisma.savedJobSearch.upsert({
      where,
      create: { auth0_user_id: userId, name, ...snapshot },
      update: snapshot,
    });
    return toSavedJobSearchDto(row);
  }

  /**
   * Copies one of the user's saved searches (AI keys included) into the
   * draft; its Locations replace the draft's when it has any. Running it is
   * a separate `POST search-runs`.
   *
   * @throws 404 `SAVED_SEARCH_NOT_FOUND` as {@link delete}.
   */
  async apply(userId: string, id: string): Promise<SearchDraftDto> {
    const row = await this.prisma.savedJobSearch.findFirst({
      where: { id, auth0_user_id: userId },
    });
    if (!row) {
      throw savedSearchNotFound();
    }
    return this.searchDraft.applySearch(userId, toSavedJobSearchDto(row));
  }

  /**
   * Deletes one of the user's saved searches.
   *
   * @throws 404 `SAVED_SEARCH_NOT_FOUND` when no search with this id belongs
   * to the user (another user's id included).
   */
  async delete(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.savedJobSearch.deleteMany({
      where: { id, auth0_user_id: userId },
    });
    if (count === 0) {
      throw savedSearchNotFound();
    }
  }
}

/** The 404 `SAVED_SEARCH_NOT_FOUND` error. */
function savedSearchNotFound(): HttpException {
  return jobsHttpError(
    'SAVED_SEARCH_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Saved search not found',
  );
}

/** Row to wire `SavedJobSearch`; malformed JSON columns degrade to empty values. */
export function toSavedJobSearchDto(row: SavedJobSearch): SavedJobSearchDto {
  return {
    id: row.id,
    name: row.name,
    queries: jsonStringArray(row.queries),
    filters: toSearchFiltersDto(row.filters),
    sort: isFeedSort(row.sort) ? row.sort : null,
    locations: toCountryList(row.locations, MAX_SEARCH_LOCATIONS),
    aiQueryKeys: jsonStringArray(row.ai_query_keys),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
