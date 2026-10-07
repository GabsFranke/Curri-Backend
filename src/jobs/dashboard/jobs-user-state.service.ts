import { Injectable } from '@nestjs/common';
import { Prisma, ProfileItemStatus, SectionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';

/** `AppUser.preferences` key holding the most recent page-1 search. */
export const LAST_SEARCH_PREFERENCE = 'jobs_last_search';

/** `AppUser.preferences` key caching the first-time query build. */
export const INITIAL_QUERIES_PREFERENCE = 'jobs_initial_queries';

/** Preference keys this service may write. */
export type JobsPreferenceKey =
  | typeof LAST_SEARCH_PREFERENCE
  | typeof INITIAL_QUERIES_PREFERENCE;

/**
 * Single-item sections that exist with empty fields until the user fills
 * them in, so an ACTIVE row alone does not mean the section is filled.
 */
const CONTENT_CHECKED_SECTIONS = new Set<SectionType>([
  SectionType.ABOUT_ME,
  SectionType.SKILLS_SUMMARY,
]);

/**
 * Per-user Jobs For You state: the one-time free match claim, preference
 * entries (last search, cached initial queries) and profile completeness.
 */
@Injectable()
export class JobsUserStateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /** The user's `preferences` object; `{}` when unset or not an object. */
  async getPreferences(userId: string): Promise<Prisma.JsonObject> {
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { preferences: true },
    });
    const preferences = user?.preferences;
    return isJsonObject(preferences) ? preferences : {};
  }

  /**
   * Number of distinct profile sections with at least one ACTIVE item.
   * ABOUT_ME and SKILLS_SUMMARY count only when their data holds at least one
   * non-empty string value.
   */
  async countFilledSections(userId: string): Promise<number> {
    const rows = await this.prisma.profileItemVersion.findMany({
      where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      distinct: ['section_type'],
      select: { section_type: true, data: true },
    });

    return rows.filter(
      (row) =>
        !CONTENT_CHECKED_SECTIONS.has(row.section_type) ||
        hasNonEmptyString(row.data),
    ).length;
  }

  /** Whether the user has already used (claimed) the free match. */
  async isFreeMatchUsed(userId: string): Promise<boolean> {
    const claim = await this.prisma.jobsFreeMatchClaim.findUnique({
      where: { auth0_user_id: userId },
      select: { auth0_user_id: true },
    });
    return claim !== null;
  }

  /**
   * Atomically claims the one-time free match.
   *
   * The claim is a row keyed by user id, so the insert itself is the lock:
   * of two concurrent claims (even on different instances) exactly one
   * succeeds, and the other hits the primary key.
   *
   * @returns `true` when this call claimed it, `false` when it was already used
   */
  async claimFreeMatch(userId: string): Promise<boolean> {
    try {
      await this.prisma.jobsFreeMatchClaim.create({
        data: { auth0_user_id: userId },
      });
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return false;
      }
      throw error;
    }
  }

  /** Gives the free match back (no job could be scored). Idempotent. */
  async releaseFreeMatch(userId: string): Promise<void> {
    await this.prisma.jobsFreeMatchClaim.deleteMany({
      where: { auth0_user_id: userId },
    });
  }

  /**
   * Sets one top-level `preferences` key with a single atomic jsonb merge, so
   * concurrent writers of other keys (for example the tutorial state) are
   * never overwritten by a stale read-modify-write.
   */
  async setPreference(
    userId: string,
    key: JobsPreferenceKey,
    value: Prisma.InputJsonValue,
  ): Promise<void> {
    const json = JSON.stringify(value);
    const updated = await this.prisma.$executeRaw`
      UPDATE "identity_billing"."app_users"
      SET preferences = (
            CASE WHEN jsonb_typeof(preferences) = 'object'
                 THEN preferences
                 ELSE '{}'::jsonb
            END
          ) || jsonb_build_object(${key}::text, ${json}::jsonb),
          updated_at = now()
      WHERE auth0_user_id = ${userId}
    `;
    if (updated !== 1) {
      this.logger.warn(
        `Preference ${key} not written: no app user row for ${userId}`,
      );
    }
  }
}

function isJsonObject(
  value: Prisma.JsonValue | undefined,
): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a section payload has at least one non-blank top-level string. */
function hasNonEmptyString(data: Prisma.JsonValue): boolean {
  if (!isJsonObject(data)) {
    return false;
  }
  return Object.values(data).some(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
}
