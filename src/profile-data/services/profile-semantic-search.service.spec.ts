import { Test, TestingModule } from '@nestjs/testing';
import { ProfileSemanticSearchService } from './profile-semantic-search.service';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';

/**
 * Unit checks of the chunked searches around their SQL. What the SQL
 * returns (pgvector ranking, ACTIVE versions only) is proven against
 * Postgres in profile-embeddings.db-spec.ts.
 */
describe('ProfileSemanticSearchService', () => {
  let service: ProfileSemanticSearchService;
  let prismaService: { $queryRaw: jest.Mock };
  let llmProxyService: { generateEmbedding: jest.Mock };

  const userId = 'test-user-id';
  const queryEmbedding = new Array(1024).fill(0.1);
  const row = {
    id: 'version-1',
    canonical_id: 'item-1',
    section_type: 'EXPERIENCE',
    data: { job_title: 'Backend Engineer' },
    version: 2,
    similarity: 0.82,
    matched_chunks: [
      {
        chunk_type: 'TITLE_ROLE',
        chunk_text: 'Backend Engineer at Acme',
        similarity: 0.82,
      },
    ],
  };

  /** The SQL text and bound values of the one `$queryRaw` call. */
  const sql = (): { text: string; values: unknown[] } => {
    const [strings, ...values] = prismaService.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    return { text: strings.join('?'), values };
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfileSemanticSearchService,
        {
          provide: PrismaService,
          useValue: { $queryRaw: jest.fn() },
        },
        {
          provide: LlmProxyService,
          useValue: { generateEmbedding: jest.fn() },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
            log: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(ProfileSemanticSearchService);
    prismaService = module.get(PrismaService);
    llmProxyService = module.get(LlmProxyService);
    llmProxyService.generateEmbedding.mockResolvedValue(queryEmbedding);
  });

  describe('searchProfileChunked', () => {
    it('embeds the query as a search query and returns the matching items', async () => {
      prismaService.$queryRaw.mockResolvedValue([row]);

      const results = await service.searchProfileChunked(
        userId,
        'Python backend experience',
      );

      expect(llmProxyService.generateEmbedding).toHaveBeenCalledWith(
        'Python backend experience',
        'search_query',
      );
      expect(results).toEqual([row]);
      const { values } = sql();
      expect(values).toContain(userId);
      expect(values).toContain(`[${queryEmbedding.join(',')}]`);
    });

    it('returns an empty object for item data that is not an object', async () => {
      prismaService.$queryRaw.mockResolvedValue([{ ...row, data: null }]);

      const [result] = await service.searchProfileChunked(userId, 'query');

      expect(result.data).toEqual({});
    });

    it.each(['', '   '])(
      'returns nothing for the query %j without embedding it',
      async (query) => {
        await expect(
          service.searchProfileChunked(userId, query),
        ).resolves.toEqual([]);
        expect(llmProxyService.generateEmbedding).not.toHaveBeenCalled();
        expect(prismaService.$queryRaw).not.toHaveBeenCalled();
      },
    );

    it.each([
      [undefined, 10],
      [5, 5],
      [100, 50],
      [0, 1],
    ])('binds the limit %p as %p', async (limit, expected) => {
      prismaService.$queryRaw.mockResolvedValue([]);

      await service.searchProfileChunked(userId, 'query', limit);

      expect(sql().values.at(-1)).toBe(expected);
    });

    it('throws a search error when the query cannot be embedded', async () => {
      llmProxyService.generateEmbedding.mockRejectedValue(
        new Error('Bedrock unavailable'),
      );

      await expect(
        service.searchProfileChunked(userId, 'query'),
      ).rejects.toThrow('Chunked profile search failed: Bedrock unavailable');
    });

    it('throws a search error when the database query fails', async () => {
      prismaService.$queryRaw.mockRejectedValue(
        new Error('Database connection lost'),
      );

      await expect(
        service.searchProfileChunked(userId, 'query'),
      ).rejects.toThrow(
        'Chunked profile search failed: Database connection lost',
      );
    });
  });

  describe('searchForJobChunked', () => {
    it('embeds the job description as a search query and returns the matching items', async () => {
      prismaService.$queryRaw.mockResolvedValue([row]);

      const results = await service.searchForJobChunked(
        userId,
        'Node.js, PostgreSQL, API design',
      );

      expect(llmProxyService.generateEmbedding).toHaveBeenCalledWith(
        'Node.js, PostgreSQL, API design',
        'search_query',
      );
      expect(results).toEqual([row]);
      expect(sql().text).toContain('>= 0.5');
    });

    it.each([
      [undefined, 20],
      [100, 50],
    ])('binds the limit %p as %p', async (limit, expected) => {
      prismaService.$queryRaw.mockResolvedValue([]);

      await service.searchForJobChunked(userId, 'Node.js', limit);

      expect(sql().values.at(-1)).toBe(expected);
    });

    it('returns nothing for an empty job description without embedding it', async () => {
      await expect(service.searchForJobChunked(userId, '  ')).resolves.toEqual(
        [],
      );
      expect(llmProxyService.generateEmbedding).not.toHaveBeenCalled();
    });

    it('throws a search error when the job description cannot be embedded', async () => {
      llmProxyService.generateEmbedding.mockRejectedValue(
        new Error('Bedrock unavailable'),
      );

      await expect(
        service.searchForJobChunked(userId, 'Node.js'),
      ).rejects.toThrow('Chunked job search failed: Bedrock unavailable');
    });
  });
});
