import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';

export interface ProfileSearchResult {
  id: string; // Version ID
  canonical_id: string; // Logical item ID
  section_type: string; // EXPERIENCE, EDUCATION, etc.
  data: Record<string, unknown>; // Full item data (JSON)
  version: number; // Version number
  similarity: number; // Similarity score (0-1)
  matched_chunks?: unknown; // Matched chunks with similarity scores (for chunked search)
}

@Injectable()
export class ProfileSemanticSearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llmProxy: LlmProxyService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Search profile items by semantic similarity
   * @param userId - Auth0 user ID
   * @param query - Natural language search query
   * @param limit - Maximum number of results (default 10, max 50)
   * @returns Array of matching profile items with similarity scores
   */
  async searchProfile(
    userId: string,
    query: string,
    limit: number = 10,
  ): Promise<ProfileSearchResult[]> {
    try {
      // Validate query is not empty or whitespace-only
      if (!query || query.trim().length === 0) {
        this.logger.warn(
          `Empty or whitespace-only query provided for user ${userId}`,
        );
        return [];
      }

      // Validate and cap limit
      const effectiveLimit = Math.min(Math.max(1, limit), 50);

      this.logger.debug(
        `Searching profile for user ${userId} with query: "${query}" (limit: ${effectiveLimit})`,
      );

      // Generate query embedding using 'search_query' input type
      const queryEmbedding = await this.llmProxy.generateEmbedding(
        query,
        'search_query',
      );

      // Convert embedding array to PostgreSQL vector format
      const embeddingVector = `[${queryEmbedding.join(',')}]`;

      // Execute pgvector similarity search using raw SQL
      // Using cosine distance operator (<=>)
      // Similarity score = 1 - distance (higher is more similar)
      const results = await this.prisma.$queryRaw<
        Array<{
          id: string;
          canonical_id: string;
          section_type: string;
          data: unknown;
          version: number;
          similarity: number;
        }>
      >`
        SELECT 
          id,
          canonical_id,
          section_type,
          data,
          version,
          1 - (content_embedding <=> ${embeddingVector}::vector) as similarity
        FROM user_content.profile_item_versions
        WHERE 
          auth0_user_id = ${userId}
          AND status = 'ACTIVE'
          AND content_embedding IS NOT NULL
        ORDER BY content_embedding <=> ${embeddingVector}::vector
        LIMIT ${effectiveLimit}
      `;

      this.logger.debug(
        `Found ${results.length} matching profile items for query: "${query}"`,
      );

      // Map results to ensure data is typed as Record<string, unknown>
      return results.map((result) => ({
        ...result,
        data:
          typeof result.data === 'object' && result.data !== null
            ? (result.data as Record<string, unknown>)
            : {},
      }));
    } catch (error) {
      this.logger.error(
        `Failed to search profile for user ${userId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new Error(
        `Profile search failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Search profile items optimized for job matching
   * @param userId - Auth0 user ID
   * @param jobDescription - Full job description or key requirements
   * @param limit - Maximum number of results (default 20)
   * @returns Array of matching profile items prioritized for job relevance
   */
  async searchForJob(
    userId: string,
    jobDescription: string,
    limit: number = 20,
  ): Promise<ProfileSearchResult[]> {
    try {
      // Validate job description is not empty or whitespace-only
      if (!jobDescription || jobDescription.trim().length === 0) {
        this.logger.warn(
          `Empty or whitespace-only job description provided for user ${userId}`,
        );
        return [];
      }

      // Validate and cap limit
      const effectiveLimit = Math.min(Math.max(1, limit), 50);

      this.logger.debug(
        `Searching profile for job match (user ${userId}, limit: ${effectiveLimit})`,
      );

      // Generate job description embedding using 'search_query' input type
      const queryEmbedding = await this.llmProxy.generateEmbedding(
        jobDescription,
        'search_query',
      );

      // Convert embedding array to PostgreSQL vector format
      const embeddingVector = `[${queryEmbedding.join(',')}]`;

      // Execute pgvector similarity search with job-specific optimizations:
      // 1. Filter by similarity threshold (>= 0.5)
      // 2. Prioritize EXPERIENCE and PROJECTS sections
      // 3. Order by section priority, then similarity
      const results = await this.prisma.$queryRaw<
        Array<{
          id: string;
          canonical_id: string;
          section_type: string;
          data: unknown;
          version: number;
          similarity: number;
        }>
      >`
        SELECT 
          id,
          canonical_id,
          section_type,
          data,
          version,
          1 - (content_embedding <=> ${embeddingVector}::vector) as similarity
        FROM user_content.profile_item_versions
        WHERE 
          auth0_user_id = ${userId}
          AND status = 'ACTIVE'
          AND content_embedding IS NOT NULL
          AND (1 - (content_embedding <=> ${embeddingVector}::vector)) >= 0.5
        ORDER BY 
          CASE section_type
            WHEN 'EXPERIENCE' THEN 1
            WHEN 'PROJECTS' THEN 2
            ELSE 3
          END,
          content_embedding <=> ${embeddingVector}::vector
        LIMIT ${effectiveLimit}
      `;

      this.logger.debug(
        `Found ${results.length} relevant profile items for job (threshold >= 0.5)`,
      );

      // Map results to ensure data is typed as Record<string, unknown>
      return results.map((result) => ({
        ...result,
        data:
          typeof result.data === 'object' && result.data !== null
            ? (result.data as Record<string, unknown>)
            : {},
      }));
    } catch (error) {
      this.logger.error(
        `Failed to search profile for job (user ${userId})`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new Error(
        `Job search failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Search profile items by semantic similarity using chunked embeddings
   * @param userId - Auth0 user ID
   * @param query - Natural language search query
   * @param limit - Maximum number of results (default 10, max 50)
   * @returns Array of matching profile items with similarity scores and matched chunks
   */
  async searchProfileChunked(
    userId: string,
    query: string,
    limit: number = 10,
  ): Promise<ProfileSearchResult[]> {
    try {
      // Validate query is not empty or whitespace-only
      if (!query || query.trim().length === 0) {
        this.logger.warn(
          `Empty or whitespace-only query provided for user ${userId}`,
        );
        return [];
      }

      // Validate and cap limit
      const effectiveLimit = Math.min(Math.max(1, limit), 50);

      this.logger.debug(
        `Searching chunked profile for user ${userId} with query: "${query}" (limit: ${effectiveLimit})`,
      );

      // Generate query embedding using 'search_query' input type for asymmetric search
      const queryEmbedding = await this.llmProxy.generateEmbedding(
        query,
        'search_query',
      );

      // Convert embedding array to PostgreSQL vector format
      const embeddingVector = `[${queryEmbedding.join(',')}]`;

      // Execute pgvector similarity search on chunks, then aggregate by version
      // Using cosine distance operator (<=>)
      // Similarity score = 1 - distance (higher is more similar)
      const results = await this.prisma.$queryRaw<
        Array<{
          id: string;
          canonical_id: string;
          section_type: string;
          data: unknown;
          version: number;
          similarity: number;
          matched_chunks: unknown;
        }>
      >`
        WITH chunk_matches AS (
          SELECT 
            c.version_id,
            c.canonical_id,
            c.section_type,
            c.chunk_type,
            c.chunk_text,
            1 - (c.content_embedding <=> ${embeddingVector}::vector) as similarity,
            ROW_NUMBER() OVER (PARTITION BY c.version_id ORDER BY c.content_embedding <=> ${embeddingVector}::vector) as rank_in_item
          FROM user_content.profile_item_chunks c
          -- Only chunks of ACTIVE versions compete for the 100 nearest
          JOIN user_content.profile_item_versions cv ON cv.id = c.version_id
          WHERE c.auth0_user_id = ${userId}
            AND cv.status = 'ACTIVE'
            AND c.content_embedding IS NOT NULL
          ORDER BY c.content_embedding <=> ${embeddingVector}::vector
          LIMIT 100
        ),
        item_scores AS (
          SELECT 
            version_id,
            canonical_id,
            section_type,
            MAX(similarity) as max_similarity,
            AVG(similarity) as avg_similarity,
            COUNT(*) as matching_chunks,
            json_agg(
              json_build_object(
                'chunk_type', chunk_type,
                'chunk_text', chunk_text,
                'similarity', similarity
              ) ORDER BY similarity DESC
            ) as matched_chunks
          FROM chunk_matches
          GROUP BY version_id, canonical_id, section_type
        )
        SELECT 
          v.id,
          v.canonical_id,
          v.section_type,
          v.data,
          v.version,
          s.max_similarity as similarity,
          s.matched_chunks
        FROM item_scores s
        JOIN user_content.profile_item_versions v ON v.id = s.version_id
        WHERE v.status = 'ACTIVE'
        ORDER BY s.max_similarity DESC
        LIMIT ${effectiveLimit}
      `;

      this.logger.debug(
        `Found ${results.length} matching profile items for query: "${query}"`,
      );

      // Map results to ensure data is typed as Record<string, unknown>
      return results.map((result) => ({
        ...result,
        data:
          typeof result.data === 'object' && result.data !== null
            ? (result.data as Record<string, unknown>)
            : {},
      }));
    } catch (error) {
      this.logger.error(
        `Failed to search chunked profile for user ${userId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new Error(
        `Chunked profile search failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Search profile items optimized for job matching using chunked embeddings
   * @param userId - Auth0 user ID
   * @param jobDescription - Full job description or key requirements
   * @param limit - Maximum number of results (default 20, max 50)
   * @returns Array of matching profile items prioritized for job relevance
   */
  async searchForJobChunked(
    userId: string,
    jobDescription: string,
    limit: number = 20,
  ): Promise<ProfileSearchResult[]> {
    try {
      // Validate job description is not empty or whitespace-only
      if (!jobDescription || jobDescription.trim().length === 0) {
        this.logger.warn(
          `Empty or whitespace-only job description provided for user ${userId}`,
        );
        return [];
      }

      // Validate and cap limit
      const effectiveLimit = Math.min(Math.max(1, limit), 50);

      this.logger.debug(
        `Searching chunked profile for job match (user ${userId}, limit: ${effectiveLimit})`,
      );

      // Generate job description embedding using 'search_query' input type
      const queryEmbedding = await this.llmProxy.generateEmbedding(
        jobDescription,
        'search_query',
      );

      // Convert embedding array to PostgreSQL vector format
      const embeddingVector = `[${queryEmbedding.join(',')}]`;

      // Execute pgvector similarity search with job-specific optimizations:
      // 1. Filter by similarity threshold (>= 0.5)
      // 2. Prioritize EXPERIENCE and PROJECTS sections
      // 3. Order by section priority, then similarity
      const results = await this.prisma.$queryRaw<
        Array<{
          id: string;
          canonical_id: string;
          section_type: string;
          data: unknown;
          version: number;
          similarity: number;
          matched_chunks: unknown;
        }>
      >`
        WITH chunk_matches AS (
          SELECT 
            c.version_id,
            c.canonical_id,
            c.section_type,
            c.chunk_type,
            c.chunk_text,
            1 - (c.content_embedding <=> ${embeddingVector}::vector) as similarity,
            ROW_NUMBER() OVER (PARTITION BY c.version_id ORDER BY c.content_embedding <=> ${embeddingVector}::vector) as rank_in_item
          FROM user_content.profile_item_chunks c
          -- Only chunks of ACTIVE versions compete for the 100 nearest
          JOIN user_content.profile_item_versions cv ON cv.id = c.version_id
          WHERE c.auth0_user_id = ${userId}
            AND cv.status = 'ACTIVE'
            AND c.content_embedding IS NOT NULL
            AND (1 - (c.content_embedding <=> ${embeddingVector}::vector)) >= 0.5
          ORDER BY c.content_embedding <=> ${embeddingVector}::vector
          LIMIT 100
        ),
        item_scores AS (
          SELECT 
            version_id,
            canonical_id,
            section_type,
            MAX(similarity) as max_similarity,
            AVG(similarity) as avg_similarity,
            COUNT(*) as matching_chunks,
            json_agg(
              json_build_object(
                'chunk_type', chunk_type,
                'chunk_text', chunk_text,
                'similarity', similarity
              ) ORDER BY similarity DESC
            ) as matched_chunks
          FROM chunk_matches
          GROUP BY version_id, canonical_id, section_type
        )
        SELECT 
          v.id,
          v.canonical_id,
          v.section_type,
          v.data,
          v.version,
          s.max_similarity as similarity,
          s.matched_chunks
        FROM item_scores s
        JOIN user_content.profile_item_versions v ON v.id = s.version_id
        WHERE v.status = 'ACTIVE'
        ORDER BY 
          CASE v.section_type
            WHEN 'EXPERIENCE' THEN 1
            WHEN 'PROJECTS' THEN 2
            ELSE 3
          END,
          s.max_similarity DESC
        LIMIT ${effectiveLimit}
      `;

      this.logger.debug(
        `Found ${results.length} relevant profile items for job (threshold >= 0.5)`,
      );

      // Map results to ensure data is typed as Record<string, unknown>
      return results.map((result) => ({
        ...result,
        data:
          typeof result.data === 'object' && result.data !== null
            ? (result.data as Record<string, unknown>)
            : {},
      }));
    } catch (error) {
      this.logger.error(
        `Failed to search chunked profile for job (user ${userId})`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new Error(
        `Chunked job search failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }
}
