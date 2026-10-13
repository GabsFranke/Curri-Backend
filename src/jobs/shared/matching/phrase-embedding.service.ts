import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import {
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_MODEL_ID,
  LlmProxyService,
} from '../../../llm-proxy/llm-proxy.service';

export type EmbeddingInputType = 'search_query' | 'search_document';

/** The cache key of a phrase: trimmed, whitespace collapsed, case kept. */
export function phraseKey(phrase: string): string {
  return phrase.replace(/\s+/g, ' ').trim();
}

/** A vector as pgvector's text form, `[0.1,0.2,...]`. */
export function vectorToText(vector: number[]): string {
  return `[${vector.join(',')}]`;
}

/** A vector read back from pgvector's text form. */
export function vectorFromText(text: string): number[] {
  return JSON.parse(text) as number[];
}

/**
 * Embeddings of short phrases (requirement texts and their alternatives),
 * cached for every user in `phrase_embeddings` by (phrase key, input type,
 * model). A miss costs one embedding request per {@link EMBEDDING_BATCH_SIZE}
 * phrases; a phrase two callers embed at once is stored once.
 */
@Injectable()
export class PhraseEmbeddingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llmProxy: LlmProxyService,
  ) {}

  /**
   * One embedding per phrase, in the order of `phrases`.
   *
   * @throws Error for an empty phrase; what `generateEmbeddings` throws when
   *   a miss cannot be embedded
   */
  async embed(
    phrases: string[],
    inputType: EmbeddingInputType,
  ): Promise<number[][]> {
    const keys = phrases.map(phraseKey);
    if (keys.some((key) => !key)) {
      throw new Error('Cannot embed an empty phrase');
    }
    const unique = [...new Set(keys)];
    if (unique.length === 0) {
      return [];
    }

    const vectors = new Map<string, number[]>();
    const cached = await this.prisma.$queryRaw<
      Array<{ phrase: string; embedding: string }>
    >`
      SELECT phrase, embedding::text AS embedding
      FROM user_content.phrase_embeddings
      WHERE input_type = ${inputType}
        AND model = ${EMBEDDING_MODEL_ID}
        AND phrase = ANY(${unique}::text[])
    `;
    for (const row of cached) {
      vectors.set(row.phrase, vectorFromText(row.embedding));
    }

    const misses = unique.filter((key) => !vectors.has(key));
    for (let start = 0; start < misses.length; start += EMBEDDING_BATCH_SIZE) {
      const batch = misses.slice(start, start + EMBEDDING_BATCH_SIZE);
      const embedded = await this.llmProxy.generateEmbeddings(batch, inputType);
      batch.forEach((key, index) => vectors.set(key, embedded[index]));
      await this.prisma.$executeRaw`
        INSERT INTO user_content.phrase_embeddings
          (phrase, input_type, model, embedding, created_at)
        SELECT p.phrase, ${inputType}, ${EMBEDDING_MODEL_ID}, p.embedding::vector,
               now() AT TIME ZONE 'UTC'
        FROM unnest(
          ${batch}::text[],
          ${embedded.map(vectorToText)}::text[]
        ) AS p(phrase, embedding)
        ON CONFLICT (phrase, input_type, model) DO NOTHING
      `;
    }

    return keys.map((key) => vectors.get(key) as number[]);
  }
}
