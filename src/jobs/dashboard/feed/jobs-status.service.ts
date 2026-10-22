import { Injectable } from '@nestjs/common';
import type { JobSearchRun } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { JobSearchService } from '../../shared/services/job-search.service';
import { SearchRunSummaryDto, SearchStatusDto } from '../core/dto/status.dto';
import {
  FREE_SCORES,
  PAID_MATCH_JOB_LIMIT,
  PROFILE_SECTIONS_REQUIRED,
} from '../core/jobs-dashboard.constants';
import { JobsUserStateService } from '../jobs-user-state.service';

/** Search run statuses that count as a finished search with results. */
export const FINISHED_SEARCH_RUN_STATUSES = ['completed', 'partial'] as const;

/**
 * `GET search-status`: the free scores, profile completeness, the latest
 * finished search run and the registered providers. Reads only; it never
 * calls a provider or a model, and it does not recover expired runs (the
 * runs routes do).
 */
@Injectable()
export class JobsStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly jobSearchService: JobSearchService,
  ) {}

  async getStatus(userId: string): Promise<SearchStatusDto> {
    const [freeScoresLeft, profileSectionsFilled, savedSearchesCount, lastRun] =
      await Promise.all([
        this.userState.freeScoresLeft(userId),
        this.userState.countFilledSections(userId),
        this.prisma.savedJobSearch.count({ where: { auth0_user_id: userId } }),
        this.latestCompletedRun(userId),
      ]);

    return {
      freeScoresLeft,
      freeScoresTotal: FREE_SCORES,
      freeMatchAvailable:
        freeScoresLeft > 0 &&
        profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED,
      freeMatchUsed: freeScoresLeft === 0,
      profileSectionsFilled,
      profileSectionsRequired: PROFILE_SECTIONS_REQUIRED,
      freeMatchJobLimit: FREE_SCORES,
      paidMatchJobLimit: PAID_MATCH_JOB_LIMIT,
      savedSearchesCount,
      hasPreviousSearch: lastRun !== null,
      lastCompletedRun: lastRun ? toSearchRunSummary(lastRun) : null,
      providers: this.jobSearchService.getRegisteredSources(),
    };
  }

  /**
   * The user's newest `completed` or `partial` search run (by creation), or
   * null: whether the user searched before, and when. (The feed shows, and
   * measures "new" from, the newest run of any status:
   * `FeedWhereResolver.newestSearchRun`.)
   */
  latestCompletedRun(userId: string): Promise<JobSearchRun | null> {
    return this.prisma.jobSearchRun.findFirst({
      where: {
        auth0_user_id: userId,
        status: { in: [...FINISHED_SEARCH_RUN_STATUSES] },
      },
      orderBy: { created_at: 'desc' },
    });
  }
}

/**
 * A finished run as `SearchRunSummary`. A finished run always has both
 * timestamps; the creation and last update times stand in defensively.
 */
function toSearchRunSummary(run: JobSearchRun): SearchRunSummaryDto {
  return {
    id: run.id,
    status: run.status === 'partial' ? 'partial' : 'completed',
    startedAt: (run.started_at ?? run.created_at).toISOString(),
    finishedAt: (run.finished_at ?? run.updated_at).toISOString(),
    postingsFound: run.postings_found,
    newPostings: run.new_postings,
  };
}
