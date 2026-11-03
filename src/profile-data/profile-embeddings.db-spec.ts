/**
 * Real-database checks of the profile chunk embeddings: what mocks cannot
 * prove (the advisory lock around the delete and insert, the pgvector
 * searches keeping chunks of superseded versions out, and the backfill's
 * selection of versions without chunks).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   PROFILE_EMBEDDINGS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/profile-data --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users and is deleted
 * afterwards. The backfill runs over the whole database, so its tests first
 * check that no other ACTIVE version lacks chunks. No model is called: the
 * embedding proxy is a stub.
 */
import { randomUUID } from 'crypto';
import type { HttpAdapterHost } from '@nestjs/core';
import {
  CreatorType,
  type Prisma,
  PrismaClient,
  ProfileItemStatus,
  SectionType,
} from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import {
  EmbeddingUnavailableError,
  type LlmProxyService,
} from '../llm-proxy/llm-proxy.service';
import type { LoggerService } from '../logger/logger.service';
import { ProfileVersionService } from './profile-version.service';
import { ProfileChunkBackfillService } from './services/profile-chunk-backfill.service';
import { ProfileChunkGeneratorService } from './services/profile-chunk-generator.service';
import { ProfileEmbeddingService } from './services/profile-embedding.service';
import { ProfileSemanticSearchService } from './services/profile-semantic-search.service';

const DB_URL = process.env.PROFILE_EMBEDDINGS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set PROFILE_EMBEDDINGS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

jest.setTimeout(60_000);

/** A 1024-dimension vector with `1` on the given axis. */
const axis = (index: number): number[] => {
  const vector = new Array<number>(1024).fill(0);
  vector[index] = 1;
  return vector;
};

const prisma = new PrismaClient({
  adapter: prismaAdapter(DB_URL),
}) as unknown as PrismaService;
const log = { log: jest.fn(), error: jest.fn() };
const logger = {
  ...log,
  warn: jest.fn(),
  debug: jest.fn(),
  setContext: jest.fn(),
} as unknown as LoggerService;
const proxy = {
  generateEmbeddings: jest.fn((texts: string[]) =>
    Promise.resolve(texts.map((_text, index) => axis(index))),
  ),
  // Every search query embeds to the first axis.
  generateEmbedding: jest.fn(() => Promise.resolve(axis(0))),
};
const embeddings = new ProfileEmbeddingService(
  prisma,
  proxy as unknown as LlmProxyService,
  logger,
  new ProfileChunkGeneratorService(logger),
);
const search = new ProfileSemanticSearchService(
  prisma,
  proxy as unknown as LlmProxyService,
  logger,
);
const versions = new ProfileVersionService(prisma, logger, embeddings);

const USER_PREFIX = 'profile-embeddings-test|';
const users: string[] = [];

async function newUser(): Promise<string> {
  const userId = `${USER_PREFIX}${randomUUID()}`;
  await prisma.appUser.create({
    data: {
      auth0_user_id: userId,
      email: `${randomUUID()}@profile-embeddings-test.local`,
    },
  });
  users.push(userId);
  return userId;
}

async function createVersion(
  userId: string,
  options: {
    canonicalId?: string;
    version?: number;
    status: ProfileItemStatus;
    sectionType?: SectionType;
    data: Prisma.InputJsonValue;
  },
): Promise<string> {
  const created = await prisma.profileItemVersion.create({
    data: {
      auth0_user_id: userId,
      canonical_id: options.canonicalId ?? randomUUID(),
      section_type: options.sectionType ?? SectionType.EXPERIENCE,
      version: options.version ?? 1,
      status: options.status,
      created_by: CreatorType.USER,
      data: options.data,
    },
  });
  return created.id;
}

/** The chunk rows of a version, in index order. */
function chunkRows(versionId: string) {
  return prisma.$queryRaw<
    Array<{ chunk_index: number; chunk_text: string; embedded: boolean }>
  >`
    SELECT chunk_index, chunk_text, content_embedding IS NOT NULL AS embedded
    FROM user_content.profile_item_chunks
    WHERE version_id = ${versionId}
    ORDER BY chunk_index, created_at
  `;
}

const EXPERIENCE = {
  job_title: 'Backend Engineer',
  company_name: 'Acme',
  description: 'Built the billing service in TypeScript',
  highlights: ['Cut invoice time by half', 'Mentored two engineers'],
};
const EXPERIENCE_TEXTS = [
  'Backend Engineer at Acme',
  EXPERIENCE.description,
  ...EXPERIENCE.highlights,
];

beforeAll(async () => {
  // Users an interrupted earlier run of this file left behind.
  await prisma.appUser.deleteMany({
    where: { auth0_user_id: { startsWith: USER_PREFIX } },
  });
});

afterAll(async () => {
  // Versions and their chunks cascade from the users.
  await prisma.appUser.deleteMany({ where: { auth0_user_id: { in: users } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  proxy.generateEmbeddings.mockClear();
});

describe('ProfileEmbeddingService.writeChunks', () => {
  it('writes one embedded row per chunk of an ACTIVE version', async () => {
    const userId = await newUser();
    const versionId = await createVersion(userId, {
      status: ProfileItemStatus.ACTIVE,
      data: EXPERIENCE,
    });

    await expect(embeddings.writeChunks(versionId)).resolves.toBe(4);

    expect(proxy.generateEmbeddings).toHaveBeenCalledTimes(1);
    expect(await chunkRows(versionId)).toEqual(
      EXPERIENCE_TEXTS.map((text, index) => ({
        chunk_index: index,
        chunk_text: text,
        embedded: true,
      })),
    );
  });

  it('leaves exactly one chunk set when two writes of the same version overlap', async () => {
    const userId = await newUser();
    const versionId = await createVersion(userId, {
      status: ProfileItemStatus.ACTIVE,
      data: EXPERIENCE,
    });
    await embeddings.writeChunks(versionId);

    // A SHARE lock on the chunks table holds both writers at their first
    // statement on it until both are waiting, so their delete and insert
    // would interleave without the advisory lock.
    const gate = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
    let writes: Promise<number[]> | undefined;
    try {
      await gate.$transaction(
        async (tx) => {
          await tx.$executeRaw`
            LOCK TABLE user_content.profile_item_chunks IN SHARE MODE
          `;
          writes = Promise.all([
            embeddings.writeChunks(versionId),
            embeddings.writeChunks(versionId),
          ]);
          // Polled outside the gate's transaction, which would keep seeing
          // the activity snapshot taken at its first read.
          for (let attempt = 0; ; attempt++) {
            const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
              SELECT count(*)::int AS waiting
              FROM pg_stat_activity
              WHERE datname = current_database()
                AND pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND (query LIKE '%pg_advisory_xact_lock%'
                  OR query LIKE '%profile_item_chunks%')
            `;
            if (waiting >= 2) {
              break;
            }
            if (attempt === 200) {
              throw new Error('The two writes never both waited');
            }
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
        },
        { timeout: 20_000 },
      );
    } finally {
      await gate.$disconnect();
      // Settled either way, so a failed gate leaves no rejection behind.
      await writes?.catch(() => undefined);
    }
    await expect(writes).resolves.toEqual([4, 4]);

    expect(proxy.generateEmbeddings).toHaveBeenCalledTimes(3);
    expect(await chunkRows(versionId)).toEqual(
      EXPERIENCE_TEXTS.map((text, index) => ({
        chunk_index: index,
        chunk_text: text,
        embedded: true,
      })),
    );
  });

  it('does not call the model for a SUPERSEDED or DRAFT version', async () => {
    const userId = await newUser();
    const canonicalId = randomUUID();
    const superseded = await createVersion(userId, {
      canonicalId,
      status: ProfileItemStatus.SUPERSEDED,
      data: EXPERIENCE,
    });
    const draft = await createVersion(userId, {
      canonicalId,
      version: 2,
      status: ProfileItemStatus.DRAFT,
      data: EXPERIENCE,
    });

    await expect(embeddings.writeChunks(superseded)).resolves.toBe(0);
    await expect(embeddings.writeChunks(draft)).resolves.toBe(0);

    expect(proxy.generateEmbeddings).not.toHaveBeenCalled();
    expect(await chunkRows(superseded)).toEqual([]);
    expect(await chunkRows(draft)).toEqual([]);
  });

  it('writes nothing for a version superseded during the model call', async () => {
    const userId = await newUser();
    const versionId = await createVersion(userId, {
      status: ProfileItemStatus.ACTIVE,
      data: EXPERIENCE,
    });
    proxy.generateEmbeddings.mockImplementationOnce(async (texts) => {
      // A second save supersedes the version while it is being embedded.
      await prisma.profileItemVersion.update({
        where: { id: versionId },
        data: { status: ProfileItemStatus.SUPERSEDED },
      });
      return texts.map((_text, index) => axis(index));
    });

    await expect(embeddings.writeChunks(versionId)).resolves.toBe(0);

    expect(proxy.generateEmbeddings).toHaveBeenCalledTimes(1);
    expect(await chunkRows(versionId)).toEqual([]);
  });

  it('writes nothing for an item deleted during the model call', async () => {
    const userId = await newUser();
    const canonicalId = randomUUID();
    const versionId = await createVersion(userId, {
      canonicalId,
      status: ProfileItemStatus.ACTIVE,
      data: EXPERIENCE,
    });
    proxy.generateEmbeddings.mockImplementationOnce(async (texts) => {
      await versions.deleteListItem(userId, canonicalId);
      return texts.map((_text, index) => axis(index));
    });

    await expect(embeddings.writeChunks(versionId)).resolves.toBe(0);

    expect(await chunkRows(versionId)).toEqual([]);
  });
});

describe('ProfileVersionService.deleteListItem', () => {
  it('archives every version of the item and deletes all their chunks', async () => {
    const userId = await newUser();
    const canonicalId = randomUUID();
    const superseded = await createVersion(userId, {
      canonicalId,
      version: 1,
      status: ProfileItemStatus.SUPERSEDED,
      data: EXPERIENCE,
    });
    const active = await createVersion(userId, {
      canonicalId,
      version: 2,
      status: ProfileItemStatus.ACTIVE,
      data: EXPERIENCE,
    });
    const other = await createVersion(userId, {
      status: ProfileItemStatus.ACTIVE,
      data: EXPERIENCE,
    });
    await insertChunks(superseded, [axis(1), axis(2)]);
    await embeddings.writeChunks(active);
    await embeddings.writeChunks(other);

    await versions.deleteListItem(userId, canonicalId);

    const statuses = await prisma.profileItemVersion.findMany({
      where: { canonical_id: canonicalId },
      select: { status: true },
    });
    expect(statuses).toEqual([
      { status: ProfileItemStatus.ARCHIVED },
      { status: ProfileItemStatus.ARCHIVED },
    ]);
    expect(await chunkRows(superseded)).toEqual([]);
    expect(await chunkRows(active)).toEqual([]);
    // Another item of the same user keeps its chunks.
    expect(await chunkRows(other)).toHaveLength(4);
  });
});

/** Stores one chunk per vector for a version, bypassing the writer. */
async function insertChunks(
  versionId: string,
  vectors: number[][],
): Promise<void> {
  const version = await prisma.profileItemVersion.findUniqueOrThrow({
    where: { id: versionId },
  });
  const indexes = vectors.map((_vector, index) => index);
  const texts = vectors.map(
    (_vector, index) => `chunk ${index} of ${versionId}`,
  );
  const literals = vectors.map((vector) => `[${vector.join(',')}]`);
  await prisma.$executeRaw`
    INSERT INTO user_content.profile_item_chunks (
      id, version_id, canonical_id, auth0_user_id, section_type,
      chunk_type, chunk_index, chunk_text, content_embedding
    )
    SELECT gen_random_uuid(), ${versionId}, ${version.canonical_id},
      ${version.auth0_user_id}, ${version.section_type}::user_content."SectionType",
      'HIGHLIGHT'::user_content."ChunkType", c.chunk_index, c.chunk_text,
      c.embedding::vector
    FROM unnest(${indexes}::int[], ${texts}::text[], ${literals}::text[])
      AS c(chunk_index, chunk_text, embedding)
  `;
}

describe('ProfileSemanticSearchService chunked searches', () => {
  // Cosine similarity 0.8 to the query (the first axis).
  const ACTIVE_VECTOR = [0.8, 0.6, ...new Array<number>(1022).fill(0)];

  /**
   * An item whose ACTIVE version has one chunk at similarity 0.8, and whose
   * SUPERSEDED previous version has 101 chunks at similarity 1: more than
   * the 100 nearest chunks the searches look at.
   */
  async function itemWithCrowdingHistory() {
    const userId = await newUser();
    const canonicalId = randomUUID();
    const superseded = await createVersion(userId, {
      canonicalId,
      version: 1,
      status: ProfileItemStatus.SUPERSEDED,
      data: { job_title: 'Old title' },
    });
    const active = await createVersion(userId, {
      canonicalId,
      version: 2,
      status: ProfileItemStatus.ACTIVE,
      data: { job_title: 'Current title' },
    });
    await insertChunks(superseded, new Array<number[]>(101).fill(axis(0)));
    await insertChunks(active, [ACTIVE_VECTOR]);
    return { userId, active };
  }

  it('searchProfileChunked finds the ACTIVE version past nearer superseded chunks', async () => {
    const { userId, active } = await itemWithCrowdingHistory();

    const results = await search.searchProfileChunked(userId, 'billing');

    expect(results.map((result) => result.id)).toEqual([active]);
    expect(results[0].similarity).toBeCloseTo(0.8, 5);
    expect(results[0].data).toEqual({ job_title: 'Current title' });
  });

  it('searchForJobChunked finds the ACTIVE version past nearer superseded chunks', async () => {
    const { userId, active } = await itemWithCrowdingHistory();

    const results = await search.searchForJobChunked(userId, 'billing');

    expect(results.map((result) => result.id)).toEqual([active]);
    expect(results[0].similarity).toBeCloseTo(0.8, 5);
  });
});

describe('ProfileChunkBackfillService.backfill', () => {
  // backfill() is called directly; only the bootstrap hook reads the
  // HTTP adapter.
  const backfill = new ProfileChunkBackfillService(prisma, embeddings, logger, {
    httpAdapter: undefined,
  } as unknown as HttpAdapterHost);

  /** ACTIVE versions without chunks in the whole database. */
  async function chunklessActiveCount(): Promise<number> {
    const [{ count }] = await prisma.$queryRaw<[{ count: number }]>`
      SELECT count(*)::int AS count
      FROM user_content.profile_item_versions v
      WHERE v.status = 'ACTIVE'
        AND NOT EXISTS (
          SELECT 1 FROM user_content.profile_item_chunks c
          WHERE c.version_id = v.id
        )
    `;
    return count;
  }

  beforeEach(async () => {
    if ((await chunklessActiveCount()) > 0) {
      throw new Error(
        'The database holds ACTIVE versions without chunks; the backfill would write to them',
      );
    }
  });

  it('fills a chunk-less ACTIVE version, skips DRAFT and SUPERSEDED ones, and ends on a version with no chunks', async () => {
    const userId = await newUser();
    try {
      const canonicalId = randomUUID();
      const superseded = await createVersion(userId, {
        canonicalId,
        version: 1,
        status: ProfileItemStatus.SUPERSEDED,
        data: EXPERIENCE,
      });
      const active = await createVersion(userId, {
        canonicalId,
        version: 2,
        status: ProfileItemStatus.ACTIVE,
        data: EXPERIENCE,
      });
      const draft = await createVersion(userId, {
        status: ProfileItemStatus.DRAFT,
        data: EXPERIENCE,
      });
      // A skill without a name yields no chunk.
      const noChunks = await createVersion(userId, {
        status: ProfileItemStatus.ACTIVE,
        sectionType: SectionType.SKILLS,
        data: { category: 'Languages' },
      });
      const alreadyChunked = await createVersion(userId, {
        status: ProfileItemStatus.ACTIVE,
        data: EXPERIENCE,
      });
      await insertChunks(alreadyChunked, [axis(3)]);

      await expect(backfill.backfill()).resolves.toBe(1);

      expect(proxy.generateEmbeddings).toHaveBeenCalledTimes(1);
      expect(proxy.generateEmbeddings).toHaveBeenCalledWith(
        EXPERIENCE_TEXTS,
        'search_document',
      );
      expect(await chunkRows(active)).toEqual(
        EXPERIENCE_TEXTS.map((text, index) => ({
          chunk_index: index,
          chunk_text: text,
          embedded: true,
        })),
      );
      expect(await chunkRows(superseded)).toEqual([]);
      expect(await chunkRows(draft)).toEqual([]);
      expect(await chunkRows(noChunks)).toEqual([]);
      expect(await chunkRows(alreadyChunked)).toEqual([
        {
          chunk_index: 0,
          chunk_text: `chunk 0 of ${alreadyChunked}`,
          embedded: true,
        },
      ]);
      expect(log.log).toHaveBeenCalledWith(
        'Profile chunk backfill: wrote chunks for 1 version(s), 1 version(s) left without chunks, 0 version(s) failed',
      );
    } finally {
      await prisma.appUser.delete({ where: { auth0_user_id: userId } });
    }
  });

  it('stops when embeddings are unavailable', async () => {
    const userId = await newUser();
    try {
      const first = await createVersion(userId, {
        status: ProfileItemStatus.ACTIVE,
        data: EXPERIENCE,
      });
      const second = await createVersion(userId, {
        status: ProfileItemStatus.ACTIVE,
        data: EXPERIENCE,
      });
      proxy.generateEmbeddings.mockRejectedValueOnce(
        new EmbeddingUnavailableError(
          'Embedding generation failed: Could not load credentials from any providers',
        ),
      );

      await expect(backfill.backfill()).resolves.toBeNull();

      expect(proxy.generateEmbeddings).toHaveBeenCalledTimes(1);
      expect(await chunkRows(first)).toEqual([]);
      expect(await chunkRows(second)).toEqual([]);
      expect(log.error).toHaveBeenCalledTimes(1);
      expect(log.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Profile chunk backfill stopped after 0 version\(s\) at version .+: Embedding generation failed: Could not load credentials from any providers$/,
        ),
        expect.any(String),
      );
    } finally {
      await prisma.appUser.delete({ where: { auth0_user_id: userId } });
    }
  });

  it('logs a version whose texts Bedrock rejects and fills the next one', async () => {
    const userId = await newUser();
    try {
      const rejected = await createVersion(userId, {
        status: ProfileItemStatus.ACTIVE,
        data: EXPERIENCE,
      });
      const next = await createVersion(userId, {
        status: ProfileItemStatus.ACTIVE,
        data: EXPERIENCE,
      });
      // What the proxy throws for a ValidationException: a plain Error.
      proxy.generateEmbeddings.mockRejectedValueOnce(
        new Error('Embedding generation failed: Malformed input request'),
      );

      await expect(backfill.backfill()).resolves.toBe(1);

      expect(proxy.generateEmbeddings).toHaveBeenCalledTimes(2);
      const [first, second] = (
        await prisma.profileItemVersion.findMany({
          where: { id: { in: [rejected, next] } },
          orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
          select: { id: true },
        })
      ).map((version) => version.id);
      expect(await chunkRows(first)).toEqual([]);
      expect(await chunkRows(second)).toHaveLength(4);
      expect(log.error).toHaveBeenCalledWith(
        `Profile chunk backfill skipped version ${first}: Embedding generation failed: Malformed input request`,
        expect.any(String),
      );
      expect(log.log).toHaveBeenCalledWith(
        'Profile chunk backfill: wrote chunks for 1 version(s), 0 version(s) left without chunks, 1 version(s) failed',
      );
    } finally {
      await prisma.appUser.delete({ where: { auth0_user_id: userId } });
    }
  });
});
