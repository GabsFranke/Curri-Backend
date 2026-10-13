import { Injectable } from '@nestjs/common';
import { ProfileItemStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { ProfileChunkGeneratorService } from './profile-chunk-generator.service';

/**
 * First key of the transaction-level advisory lock that serializes the chunk
 * writes of one version (the second key is `hashtext(version id)`). Locks
 * taken with two int keys never collide with locks taken with one bigint key.
 */
export const PROFILE_CHUNKS_LOCK_NAMESPACE = 41_207;

/**
 * Service responsible for generating and storing embeddings for profile items
 * Embeddings enable semantic search of profile data using natural language queries
 */
@Injectable()
export class ProfileEmbeddingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llmProxy: LlmProxyService,
    private readonly logger: LoggerService,
    private readonly chunkGenerator: ProfileChunkGeneratorService,
  ) {}

  /**
   * Writes the chunk embeddings of a version for callers that fire and forget
   * it after a profile write: a failure is logged, never thrown.
   *
   * @param versionId - The ID of the ProfileItemVersion to generate chunked embeddings for
   */
  async generateChunkedEmbeddingsAsync(versionId: string): Promise<void> {
    try {
      await this.writeChunks(versionId);
    } catch (error) {
      this.logger.error(
        `Failed to write chunked embeddings for version ${versionId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Replaces the chunks of a version with freshly embedded ones. Chunks the
   * item data, drops empty chunk texts, embeds the rest in batched Bedrock
   * calls, then deletes the old chunks and inserts the new ones in one
   * transaction under an advisory lock on the version, so writes of the same
   * version that overlap (a save racing the backfill, two instances) leave
   * exactly one chunk set.
   *
   * Does nothing, and calls no model, for a version that is missing or not
   * ACTIVE when it starts, or that yields no chunks. Under the lock it reads
   * the status again with a share lock on the version row, and writes nothing
   * when the version stopped being ACTIVE (or was deleted) during the model
   * call; the row lock holds off a supersede, archive or delete of the
   * version until the chunks are committed.
   *
   * @param versionId - The ID of the ProfileItemVersion to write chunks for
   * @returns How many chunks were written
   * @throws When the embedding call or the database write fails
   */
  async writeChunks(versionId: string): Promise<number> {
    const version = await this.prisma.profileItemVersion.findUnique({
      where: { id: versionId },
    });

    if (!version) {
      this.logger.warn(
        `Version ${versionId} not found for chunked embedding generation`,
      );
      return 0;
    }

    if (version.status !== ProfileItemStatus.ACTIVE) {
      this.logger.debug(
        `Version ${versionId} is ${version.status}, skipping chunked embeddings`,
      );
      return 0;
    }

    const chunks = this.chunkGenerator
      .generateChunks(version.data, version.section_type)
      .filter((chunk) => chunk.text.trim().length > 0);

    if (chunks.length === 0) {
      this.logger.warn(
        `No chunks generated for version ${versionId}, section type: ${version.section_type}`,
      );
      return 0;
    }

    const embeddings = await this.llmProxy.generateEmbeddings(
      chunks.map((chunk) => chunk.text),
      'search_document',
    );

    const types = chunks.map((chunk) => chunk.type);
    const indexes = chunks.map((_chunk, index) => index);
    const texts = chunks.map((chunk) => chunk.text);
    const vectors = embeddings.map((embedding) => `[${embedding.join(',')}]`);

    const written = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(${PROFILE_CHUNKS_LOCK_NAMESPACE}::int, hashtext(${versionId}))
      `;
      const [current] = await tx.$queryRaw<
        Array<{ status: ProfileItemStatus }>
      >`
        SELECT status FROM user_content.profile_item_versions
        WHERE id = ${versionId}
        FOR SHARE
      `;
      if (current?.status !== ProfileItemStatus.ACTIVE) {
        return false;
      }
      await tx.$executeRaw`
        DELETE FROM user_content.profile_item_chunks
        WHERE version_id = ${versionId}
      `;
      await tx.$executeRaw`
        INSERT INTO user_content.profile_item_chunks (
          id, version_id, canonical_id, auth0_user_id, section_type,
          chunk_type, chunk_index, chunk_text, content_embedding
        )
        SELECT
          gen_random_uuid(),
          ${versionId},
          ${version.canonical_id},
          ${version.auth0_user_id},
          ${version.section_type}::user_content."SectionType",
          c.chunk_type::user_content."ChunkType",
          c.chunk_index,
          c.chunk_text,
          c.embedding::vector
        FROM unnest(
          ${types}::text[],
          ${indexes}::int[],
          ${texts}::text[],
          ${vectors}::text[]
        ) AS c(chunk_type, chunk_index, chunk_text, embedding)
      `;
      return true;
    });

    if (!written) {
      this.logger.debug(
        `Version ${versionId} stopped being ACTIVE during the embedding call, no chunks written`,
      );
      return 0;
    }

    this.logger.debug(
      `Successfully generated ${chunks.length} chunked embeddings for version ${versionId}`,
    );
    return chunks.length;
  }
}
