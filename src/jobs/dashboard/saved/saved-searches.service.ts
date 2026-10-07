import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, SavedJobSearch } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  JobSearchFiltersDto,
  MATCH_TIERS,
} from '../../dto/job-search-filters.dto';
import { jobsHttpError } from '../../dto/jobs-http-errors';
import type { MatchTier } from '../../types/job-search.types';
import { CreateSavedSearchDto } from './dto/create-saved-search.dto';
import { SavedJobSearchDto } from './dto/saved-responses.dto';

/** Most saved searches one user may keep (contract `SAVED_SEARCHES_LIMIT`). */
export const MAX_SAVED_SEARCHES = 20;

/**
 * Named query sets a user can reload in the Jobs For You dashboard.
 *
 * Names are unique per user (`@@unique([auth0_user_id, name])`), and saving
 * under an existing name overwrites it. The limit is checked before an
 * insert, so two concurrent creates at 19 rows can both succeed; it is a
 * soft cap, which is enough for a UI quota.
 */
@Injectable()
export class SavedSearchesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The user's saved searches, most recently updated first. */
  async list(userId: string): Promise<SavedJobSearchDto[]> {
    const rows = await this.prisma.savedJobSearch.findMany({
      where: { auth0_user_id: userId },
      orderBy: { updated_at: 'desc' },
    });
    return rows.map(toSavedJobSearchDto);
  }

  /**
   * Creates the search, or overwrites the queries and filters of the user's
   * search with the same name.
   *
   * @throws 409 `SAVED_SEARCHES_LIMIT` when this would create the 21st.
   */
  async upsertByName(
    userId: string,
    request: CreateSavedSearchDto,
  ): Promise<SavedJobSearchDto> {
    const where: Prisma.SavedJobSearchWhereUniqueInput = {
      auth0_user_id_name: { auth0_user_id: userId, name: request.name },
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

    const queries = dedupeQueries(request.queries);
    const filters = request.filters
      ? toFiltersJson(request.filters)
      : Prisma.DbNull;

    const row = await this.prisma.savedJobSearch.upsert({
      where,
      create: {
        auth0_user_id: userId,
        name: request.name,
        queries,
        filters,
      },
      update: { queries, filters },
    });
    return toSavedJobSearchDto(row);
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
      throw jobsHttpError(
        'SAVED_SEARCH_NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'Saved search not found',
      );
    }
  }
}

/** Row to wire `SavedJobSearch`; malformed JSON columns degrade to empty values. */
export function toSavedJobSearchDto(row: SavedJobSearch): SavedJobSearchDto {
  return {
    id: row.id,
    name: row.name,
    queries: Array.isArray(row.queries)
      ? row.queries.filter((item): item is string => typeof item === 'string')
      : [],
    filters: toFiltersDto(row.filters),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Drops case-insensitive, whitespace-collapsed duplicates, keeping the first. */
function dedupeQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  return queries.filter((query) => {
    const key = query.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** The set filter fields as a plain JSON object. */
function toFiltersJson(filters: JobSearchFiltersDto): Prisma.InputJsonObject {
  const json: Record<string, Prisma.InputJsonValue> = {};
  if (filters.remote !== undefined) {
    json.remote = filters.remote;
  }
  if (filters.salaryMin !== undefined) {
    json.salaryMin = filters.salaryMin;
  }
  if (filters.sources !== undefined) {
    json.sources = [...filters.sources];
  }
  if (filters.matchTier !== undefined) {
    json.matchTier = filters.matchTier;
  }
  return json;
}

/** Stored filters JSON to the wire shape, keeping only well-typed fields. */
function toFiltersDto(value: Prisma.JsonValue): JobSearchFiltersDto | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const filters: JobSearchFiltersDto = {};
  if (typeof value.remote === 'boolean') {
    filters.remote = value.remote;
  }
  if (typeof value.salaryMin === 'number') {
    filters.salaryMin = value.salaryMin;
  }
  if (Array.isArray(value.sources)) {
    filters.sources = value.sources.filter(
      (source): source is string => typeof source === 'string',
    );
  }
  if (
    typeof value.matchTier === 'string' &&
    MATCH_TIERS.includes(value.matchTier as MatchTier)
  ) {
    filters.matchTier = value.matchTier as MatchTier;
  }
  return filters;
}
