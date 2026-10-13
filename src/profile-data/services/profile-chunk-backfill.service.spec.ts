import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ProfileItemStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { ProfileEmbeddingService } from './profile-embedding.service';
import { EmbeddingUnavailableError } from '../../llm-proxy/llm-proxy.service';
import {
  PROFILE_CHUNK_BACKFILL_BATCH_SIZE,
  ProfileChunkBackfillService,
} from './profile-chunk-backfill.service';

interface Row {
  id: string;
  created_at: Date;
}

/** `count` versions created one second apart, from second `from`. */
function rows(count: number, from = 0): Row[] {
  return Array.from({ length: count }, (_v, i) => ({
    id: `v-${String(from + i).padStart(4, '0')}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, from + i)),
  }));
}

function build(adapterHost: object = { httpAdapter: {} }) {
  const prisma = {
    profileItemVersion: { findMany: jest.fn() },
  };
  const embeddings = { writeChunks: jest.fn().mockResolvedValue(3) };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new ProfileChunkBackfillService(
    prisma as never,
    embeddings as never,
    logger as never,
    adapterHost as never,
  );
  return { service, prisma, embeddings, logger };
}

/** A module holding only the backfill service, over stubs. */
function backfillHostModule(findMany: jest.Mock) {
  @Module({
    providers: [
      ProfileChunkBackfillService,
      {
        provide: PrismaService,
        useValue: { profileItemVersion: { findMany } },
      },
      {
        provide: ProfileEmbeddingService,
        useValue: { writeChunks: jest.fn() },
      },
      {
        provide: LoggerService,
        useValue: { log: jest.fn(), error: jest.fn() },
      },
    ],
  })
  class BackfillHostModule {}
  return BackfillHostModule;
}

describe('ProfileChunkBackfillService', () => {
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    env = { ...process.env };
  });

  afterEach(() => {
    process.env = env;
  });

  describe('onApplicationBootstrap', () => {
    it('does nothing under NODE_ENV=test', () => {
      process.env.NODE_ENV = 'test';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.profileItemVersion.findMany).not.toHaveBeenCalled();
    });

    it('does nothing when PROFILE_EMBEDDING_BACKFILL_DISABLED=true', () => {
      process.env.NODE_ENV = 'production';
      process.env.PROFILE_EMBEDDING_BACKFILL_DISABLED = 'true';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.profileItemVersion.findMany).not.toHaveBeenCalled();
    });

    it('does nothing without an HTTP adapter', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.PROFILE_EMBEDDING_BACKFILL_DISABLED;
      const { service, prisma } = build({ httpAdapter: undefined });

      service.onApplicationBootstrap();

      expect(prisma.profileItemVersion.findMany).not.toHaveBeenCalled();
    });

    it('runs in an HTTP application made by NestFactory.create', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.PROFILE_EMBEDDING_BACKFILL_DISABLED;
      const findMany = jest.fn().mockResolvedValue([]);

      const app = await NestFactory.create(backfillHostModule(findMany), {
        logger: false,
      });
      try {
        await app.init();
        expect(findMany).toHaveBeenCalledTimes(1);
      } finally {
        await app.close();
      }
    });

    it('does nothing in a standalone application context (CLI scripts)', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.PROFILE_EMBEDDING_BACKFILL_DISABLED;
      const findMany = jest.fn().mockResolvedValue([]);

      // createApplicationContext runs the bootstrap hooks itself.
      const context = await NestFactory.createApplicationContext(
        backfillHostModule(findMany),
        { logger: false },
      );
      try {
        expect(findMany).not.toHaveBeenCalled();
      } finally {
        await context.close();
      }
    });

    it('starts the backfill without waiting for it', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.PROFILE_EMBEDDING_BACKFILL_DISABLED;
      const { service, prisma, logger } = build();
      let release: (value: Row[]) => void = () => undefined;
      prisma.profileItemVersion.findMany.mockReturnValue(
        new Promise<Row[]>((resolve) => {
          release = resolve;
        }),
      );

      expect(service.onApplicationBootstrap()).toBeUndefined();
      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledTimes(1);
      expect(logger.log).not.toHaveBeenCalled();

      release([]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(logger.log).toHaveBeenCalledWith(
        'Profile chunk backfill: wrote chunks for 0 version(s), 0 version(s) left without chunks, 0 version(s) failed',
      );
    });
  });

  describe('backfill', () => {
    it('selects ACTIVE versions without chunks, oldest first, and writes each one in turn', async () => {
      const { service, prisma, embeddings, logger } = build();
      const batch = rows(3);
      prisma.profileItemVersion.findMany.mockResolvedValueOnce(batch);
      const order: string[] = [];
      let inFlight = 0;
      embeddings.writeChunks.mockImplementation(async (id: string) => {
        inFlight++;
        expect(inFlight).toBe(1);
        order.push(id);
        await new Promise((resolve) => setImmediate(resolve));
        inFlight--;
        return 2;
      });

      await expect(service.backfill()).resolves.toBe(3);

      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledWith({
        where: { status: ProfileItemStatus.ACTIVE, chunks: { none: {} } },
        select: { id: true, created_at: true },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        take: PROFILE_CHUNK_BACKFILL_BATCH_SIZE,
      });
      expect(order).toEqual(batch.map((row) => row.id));
      expect(logger.log).toHaveBeenCalledWith(
        'Profile chunk backfill: wrote chunks for 3 version(s), 0 version(s) left without chunks, 0 version(s) failed',
      );
    });

    it('selects the next batch after the last version seen, until a short batch', async () => {
      const { service, prisma, embeddings } = build();
      const first = rows(PROFILE_CHUNK_BACKFILL_BATCH_SIZE);
      const second = rows(2, PROFILE_CHUNK_BACKFILL_BATCH_SIZE);
      prisma.profileItemVersion.findMany
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(second);

      await expect(service.backfill()).resolves.toBe(
        PROFILE_CHUNK_BACKFILL_BATCH_SIZE + 2,
      );

      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledTimes(2);
      const last = first[first.length - 1];
      expect(prisma.profileItemVersion.findMany.mock.calls[1][0].where).toEqual(
        {
          status: ProfileItemStatus.ACTIVE,
          chunks: { none: {} },
          OR: [
            { created_at: { gt: last.created_at } },
            { created_at: last.created_at, id: { gt: last.id } },
          ],
        },
      );
      expect(embeddings.writeChunks).toHaveBeenCalledTimes(
        PROFILE_CHUNK_BACKFILL_BATCH_SIZE + 2,
      );
    });

    it('moves past versions that yield no chunks and ends', async () => {
      const { service, prisma, embeddings, logger } = build();
      // A full batch of versions that stay without chunks: selecting
      // without the cursor would return them again forever.
      const chunkless = rows(PROFILE_CHUNK_BACKFILL_BATCH_SIZE);
      prisma.profileItemVersion.findMany
        .mockResolvedValueOnce(chunkless)
        .mockResolvedValueOnce([]);
      embeddings.writeChunks.mockResolvedValue(0);

      await expect(service.backfill()).resolves.toBe(0);

      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledTimes(2);
      expect(
        prisma.profileItemVersion.findMany.mock.calls[1][0].where.OR[1],
      ).toEqual({
        created_at: chunkless[chunkless.length - 1].created_at,
        id: { gt: chunkless[chunkless.length - 1].id },
      });
      expect(logger.log).toHaveBeenCalledWith(
        `Profile chunk backfill: wrote chunks for 0 version(s), ${PROFILE_CHUNK_BACKFILL_BATCH_SIZE} version(s) left without chunks, 0 version(s) failed`,
      );
    });

    it('stops when embeddings are unavailable, with one log line', async () => {
      const { service, prisma, embeddings, logger } = build();
      prisma.profileItemVersion.findMany.mockResolvedValueOnce(rows(4));
      embeddings.writeChunks
        .mockResolvedValueOnce(2)
        .mockRejectedValueOnce(
          new EmbeddingUnavailableError(
            'Embedding generation failed: Could not load credentials',
          ),
        );

      await expect(service.backfill()).resolves.toBeNull();

      expect(embeddings.writeChunks).toHaveBeenCalledTimes(2);
      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Profile chunk backfill stopped after 1 version(s) at version v-0001: Embedding generation failed: Could not load credentials',
        expect.any(String),
      );
      expect(logger.log).not.toHaveBeenCalled();
    });

    it('logs a version whose write fails for that version and goes on', async () => {
      const { service, prisma, embeddings, logger } = build();
      prisma.profileItemVersion.findMany.mockResolvedValueOnce(rows(3));
      embeddings.writeChunks
        .mockResolvedValueOnce(2)
        .mockRejectedValueOnce(
          new Error(
            'Foreign key constraint violated: profile_item_chunks_version_id_fkey',
          ),
        )
        .mockResolvedValueOnce(4);

      await expect(service.backfill()).resolves.toBe(2);

      expect(embeddings.writeChunks).toHaveBeenCalledTimes(3);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Profile chunk backfill skipped version v-0001: Foreign key constraint violated: profile_item_chunks_version_id_fkey',
        expect.any(String),
      );
      expect(logger.log).toHaveBeenCalledWith(
        'Profile chunk backfill: wrote chunks for 2 version(s), 0 version(s) left without chunks, 1 version(s) failed',
      );
    });

    it('logs a failed selection without a version', async () => {
      const { service, prisma, logger } = build();
      prisma.profileItemVersion.findMany.mockRejectedValue(
        new Error('Connection lost'),
      );

      await expect(service.backfill()).resolves.toBeNull();

      expect(logger.error).toHaveBeenCalledWith(
        'Profile chunk backfill stopped after 0 version(s): Connection lost',
        expect.any(String),
      );
    });
  });
});
