import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ProfileItemStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { EmbeddingUnavailableError } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { ProfileEmbeddingService } from './profile-embedding.service';

/** Versions selected per batch. */
export const PROFILE_CHUNK_BACKFILL_BATCH_SIZE = 50;

/**
 * Writes the chunk embeddings of ACTIVE profile versions that have none:
 * versions saved while the save path still wrote to the dropped
 * `content_embedding` column, or whose chunk write failed.
 *
 * Runs once on bootstrap of the HTTP application, in the background:
 * startup does not wait for it and a failure is only logged. Skipped in a
 * standalone application context (`NestFactory.createApplicationContext`,
 * which CLI scripts use and which has no HTTP adapter), and when
 * `NODE_ENV === 'test'` or `PROFILE_EMBEDDING_BACKFILL_DISABLED === 'true'`.
 */
@Injectable()
export class ProfileChunkBackfillService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: ProfileEmbeddingService,
    private readonly logger: LoggerService,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  onApplicationBootstrap(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.PROFILE_EMBEDDING_BACKFILL_DISABLED === 'true' ||
      !this.adapterHost.httpAdapter
    ) {
      return;
    }
    void this.backfill();
  }

  /**
   * Runs the chunk writer for every ACTIVE version without chunks, oldest
   * first, one version at a time, selecting
   * {@link PROFILE_CHUNK_BACKFILL_BATCH_SIZE} at a time after the last one
   * seen (by `created_at`, then `id`). A version whose data yields no chunk
   * stays without chunks and is not selected again in the run.
   *
   * A write that fails for its own version (Bedrock rejected its texts, a
   * database error on its rows) is logged with the version and the run goes
   * on. When embeddings are unavailable ({@link EmbeddingUnavailableError}:
   * Bedrock not configured, refusing the credentials, throttling or down)
   * or the selection fails, the run stops with one log line instead of
   * failing again on every remaining version. Logs the counts when done.
   * Two instances running it at once may embed a version twice; the
   * writer's lock keeps one chunk set.
   *
   * @returns How many versions got chunks, or `null` when it stopped on a failure
   */
  async backfill(): Promise<number | null> {
    let filled = 0;
    let empty = 0;
    let failed = 0;
    let current: string | undefined;
    let after: { id: string; created_at: Date } | undefined;
    try {
      for (;;) {
        const versions = await this.prisma.profileItemVersion.findMany({
          where: {
            status: ProfileItemStatus.ACTIVE,
            chunks: { none: {} },
            ...(after && {
              OR: [
                { created_at: { gt: after.created_at } },
                { created_at: after.created_at, id: { gt: after.id } },
              ],
            }),
          },
          select: { id: true, created_at: true },
          orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
          take: PROFILE_CHUNK_BACKFILL_BATCH_SIZE,
        });

        for (const version of versions) {
          current = version.id;
          let written: number;
          try {
            written = await this.embeddings.writeChunks(version.id);
          } catch (error) {
            if (error instanceof EmbeddingUnavailableError) {
              throw error;
            }
            failed++;
            this.logger.error(
              `Profile chunk backfill skipped version ${version.id}: ${error instanceof Error ? error.message : 'Unknown error'}`,
              error instanceof Error ? error.stack : undefined,
            );
            continue;
          }
          if (written > 0) {
            filled++;
          } else {
            empty++;
          }
        }
        current = undefined;

        if (versions.length < PROFILE_CHUNK_BACKFILL_BATCH_SIZE) {
          break;
        }
        after = versions[versions.length - 1];
      }
      this.logger.log(
        `Profile chunk backfill: wrote chunks for ${filled} version(s), ${empty} version(s) left without chunks, ${failed} version(s) failed`,
      );
      return filled;
    } catch (error) {
      this.logger.error(
        `Profile chunk backfill stopped after ${filled} version(s)${current ? ` at version ${current}` : ''}: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }
}
