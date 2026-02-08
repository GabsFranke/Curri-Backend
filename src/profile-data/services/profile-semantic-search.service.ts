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
      // Validate and cap limit
      const effectiveLimit = Math.min(Math.max(1, limit), 50);

      this.logger.debug(
        `Searching profile for user ${userId} with query: "${query}" (limit: ${effectiveLimit})`,
      );

      // Generate query embedding
      const queryEmbedding = await this.llmProxy.generateEmbedding(query);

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
      // Validate and cap limit
      const effectiveLimit = Math.min(Math.max(1, limit), 50);

      this.logger.debug(
        `Searching profile for job match (user ${userId}, limit: ${effectiveLimit})`,
      );

      // Generate job description embedding
      const queryEmbedding =
        await this.llmProxy.generateEmbedding(jobDescription);

      // Convert embedding array to PostgreSQL vector format
      const embeddingVector = `[${queryEmbedding.join(',')}]`;

      // Execute pgvector similarity search with job-specific optimizations:
      // 1. Filter by similarity threshold (>= 0.7)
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
          AND (1 - (content_embedding <=> ${embeddingVector}::vector)) >= 0.7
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
        `Found ${results.length} relevant profile items for job (threshold >= 0.7)`,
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
}
