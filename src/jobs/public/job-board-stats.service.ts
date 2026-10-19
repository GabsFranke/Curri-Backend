import {
  HttpStatus,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { jobsHttpError } from '../dto/jobs-http-errors';
import { companyStackKey } from '../shared/postings/company-key.util';
import { maxPostingAgeDays } from '../shared/postings/posting.constants';
import { JobSearchService } from '../shared/services/job-search.service';
import type { JobBoardStatsResponseDto } from './dto/job-board-query.dto';
import { boardVisibleSql } from './job-board-feed.service';

/** How long one instance serves the board stats before it counts them again. */
export const BOARD_STATS_TTL_MS = 30 * 60_000;

/** One company name of the visible jobs and how many of them it posted. */
interface CompanyRow {
  company: string;
  jobs: number;
}

/**
 * The whole board in two numbers, as a visitor can find it: the jobs the
 * visibility rule ({@link boardVisibleSql}) lets through, and their
 * distinct companies by {@link companyStackKey} (a null key, such as
 * "Confidential", is no company). Jobs on two sites count twice: the rule
 * reads rows, and merging duplicates is the list's job. With `checkedAt`,
 * the oldest last run of the warm company job board sites, so a stalled
 * site shows.
 *
 * Counted on the web service and kept per instance for
 * {@link BOARD_STATS_TTL_MS}: one count at a time (callers share it); past
 * that age the kept numbers are still served while one recount runs in
 * the background; a failed recount keeps them and logs. Warmed at boot
 * without holding the boot (never under `NODE_ENV=test`).
 */
@Injectable()
export class JobBoardStatsService implements OnApplicationBootstrap {
  /** The last numbers counted on this instance. */
  private current?: JobBoardStatsResponseDto;
  /** The count under way, shared by every caller. */
  private counting?: Promise<JobBoardStatsResponseDto>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: JobSearchService,
    private readonly logger: LoggerService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    this.refresh().catch(() => undefined);
  }

  /**
   * `GET job-board/stats`: the numbers kept on this instance (a recount
   * starts in the background once they are {@link BOARD_STATS_TTL_MS}
   * old), or the first count, waited for.
   *
   * @throws 503 `STATS_UNAVAILABLE` when nothing was counted yet and the
   * count failed
   */
  async stats(): Promise<JobBoardStatsResponseDto> {
    const current = this.current;
    if (current) {
      if (Date.now() - Date.parse(current.computedAt) >= BOARD_STATS_TTL_MS) {
        this.refresh().catch(() => undefined);
      }
      return current;
    }
    try {
      return await this.refresh();
    } catch {
      throw jobsHttpError(
        'STATS_UNAVAILABLE',
        HttpStatus.SERVICE_UNAVAILABLE,
        'The job board numbers are not available right now.',
      );
    }
  }

  /** Counts again, or joins the count under way; keeps the result. */
  private refresh(): Promise<JobBoardStatsResponseDto> {
    if (!this.counting) {
      this.counting = this.count(new Date())
        .then((stats) => {
          this.current = stats;
          return stats;
        })
        .catch((error: unknown) => {
          this.logger.error(
            `Could not count the job board stats${this.current ? ' (the last numbers are kept)' : ''}: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined,
          );
          throw error;
        })
        .finally(() => {
          this.counting = undefined;
        });
    }
    return this.counting;
  }

  /**
   * One read of the visible jobs grouped by company name (the job count is
   * their sum), folded by {@link companyStackKey} in code, and one read of
   * the warm sites' last runs.
   */
  private async count(now: Date): Promise<JobBoardStatsResponseDto> {
    const visible = boardVisibleSql(
      'p',
      this.search.getPublicBoardSources(),
      now,
      maxPostingAgeDays(),
    );
    const [rows, sites] = await Promise.all([
      this.prisma.$queryRaw<CompanyRow[]>(Prisma.sql`
        SELECT p.company, count(*)::int AS jobs
        FROM "user_content"."job_postings" p
        WHERE ${visible}
        GROUP BY p.company
      `),
      this.prisma.boardIndexSite.findMany({
        where: { warm_at: { not: null }, last_run_at: { not: null } },
        select: { last_run_at: true },
      }),
    ]);

    let jobs = 0;
    const companies = new Set<string>();
    for (const row of rows) {
      jobs += row.jobs;
      const key = companyStackKey(row.company);
      if (key !== null) {
        companies.add(key);
      }
    }
    const runs = sites
      .map((site) => site.last_run_at?.getTime())
      .filter((time): time is number => time !== undefined);
    return {
      jobs,
      companies: companies.size,
      checkedAt:
        runs.length > 0 ? new Date(Math.min(...runs)).toISOString() : null,
      computedAt: now.toISOString(),
    };
  }
}
