import { Test, TestingModule } from '@nestjs/testing';
import { ChunkType, ProfileItemStatus, SectionType } from '@prisma/client';
import {
  PROFILE_CHUNKS_LOCK_NAMESPACE,
  ProfileEmbeddingService,
} from './profile-embedding.service';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { ProfileChunkGeneratorService } from './profile-chunk-generator.service';

describe('ProfileEmbeddingService', () => {
  let service: ProfileEmbeddingService;
  let prismaService: any;
  let llmProxyService: any;
  let loggerService: any;
  let chunkGeneratorService: any;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfileEmbeddingService,
        {
          provide: PrismaService,
          useValue: {
            profileItemVersion: {
              findUnique: jest.fn(),
            },
            $executeRaw: jest.fn(),
            $transaction: jest.fn(),
          },
        },
        {
          provide: LlmProxyService,
          useValue: {
            generateEmbedding: jest.fn(),
            generateEmbeddings: jest.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
          },
        },
        {
          provide: ProfileChunkGeneratorService,
          useValue: {
            generateChunks: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ProfileEmbeddingService>(ProfileEmbeddingService);
    prismaService = module.get(PrismaService);
    llmProxyService = module.get(LlmProxyService);
    loggerService = module.get(LoggerService);
    chunkGeneratorService = module.get(ProfileChunkGeneratorService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('generateChunkedEmbeddingsAsync', () => {
    const versionId = 'version-1';
    const activeVersion = {
      id: versionId,
      canonical_id: 'experience-1',
      auth0_user_id: 'user-1',
      section_type: SectionType.EXPERIENCE,
      status: ProfileItemStatus.ACTIVE,
      data: { job_title: 'Developer', company_name: 'Acme' },
    };
    const vector = (n: number): number[] => new Array(1024).fill(n);
    let txExecuteRaw: jest.Mock;
    let txQueryRaw: jest.Mock;

    beforeEach(() => {
      txExecuteRaw = jest.fn().mockResolvedValue(0);
      // The status read under the lock.
      txQueryRaw = jest
        .fn()
        .mockResolvedValue([{ status: ProfileItemStatus.ACTIVE }]);
      prismaService.$transaction.mockImplementation(
        (callback: (tx: unknown) => Promise<unknown>) =>
          callback({ $executeRaw: txExecuteRaw, $queryRaw: txQueryRaw }),
      );
    });

    /** The SQL text and bound values of one `$executeRaw` call. */
    const sqlOf = (call: unknown[]): { text: string; values: unknown[] } => ({
      text: (call[0] as TemplateStringsArray).join('?'),
      values: call.slice(1),
    });

    it('embeds every chunk of the item in one batched call and writes them in one transaction', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
        { type: ChunkType.DESCRIPTION, text: 'Built the billing service' },
        { type: ChunkType.HIGHLIGHT, text: 'Cut costs by 30%' },
      ]);
      llmProxyService.generateEmbeddings.mockResolvedValue([
        vector(1),
        vector(2),
        vector(3),
      ]);

      await expect(
        service.generateChunkedEmbeddingsAsync(versionId),
      ).resolves.toBeUndefined();

      expect(llmProxyService.generateEmbeddings).toHaveBeenCalledTimes(1);
      expect(llmProxyService.generateEmbeddings).toHaveBeenCalledWith(
        ['Developer at Acme', 'Built the billing service', 'Cut costs by 30%'],
        'search_document',
      );
      expect(llmProxyService.generateEmbedding).not.toHaveBeenCalled();
      expect(prismaService.$transaction).toHaveBeenCalledTimes(1);
      expect(prismaService.$executeRaw).not.toHaveBeenCalled();

      expect(txExecuteRaw).toHaveBeenCalledTimes(3);
      const [lock, remove, insert] = txExecuteRaw.mock.calls.map(sqlOf);
      expect(lock.text).toContain('pg_advisory_xact_lock');
      expect(lock.values).toEqual([PROFILE_CHUNKS_LOCK_NAMESPACE, versionId]);
      const status = sqlOf(txQueryRaw.mock.calls[0]);
      expect(status.text).toContain('FOR SHARE');
      expect(status.values).toEqual([versionId]);
      expect(
        txExecuteRaw.mock.invocationCallOrder[0] <
          txQueryRaw.mock.invocationCallOrder[0] &&
          txQueryRaw.mock.invocationCallOrder[0] <
            txExecuteRaw.mock.invocationCallOrder[1],
      ).toBe(true);
      expect(remove.text).toContain(
        'DELETE FROM user_content.profile_item_chunks',
      );
      expect(remove.values).toEqual([versionId]);
      expect(insert.text).toContain(
        'INSERT INTO user_content.profile_item_chunks',
      );
      expect(insert.values).toEqual([
        versionId,
        'experience-1',
        'user-1',
        SectionType.EXPERIENCE,
        [ChunkType.TITLE_ROLE, ChunkType.DESCRIPTION, ChunkType.HIGHLIGHT],
        [0, 1, 2],
        ['Developer at Acme', 'Built the billing service', 'Cut costs by 30%'],
        [1, 2, 3].map((n) => `[${vector(n).join(',')}]`),
      ]);
    });

    it('drops empty and whitespace-only chunk texts before embedding', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
        { type: ChunkType.DESCRIPTION, text: '   ' },
        { type: ChunkType.METADATA, text: '' },
        { type: ChunkType.HIGHLIGHT, text: 'Cut costs by 30%' },
      ]);
      llmProxyService.generateEmbeddings.mockResolvedValue([
        vector(1),
        vector(2),
      ]);

      await expect(service.writeChunks(versionId)).resolves.toBe(2);

      expect(llmProxyService.generateEmbeddings).toHaveBeenCalledWith(
        ['Developer at Acme', 'Cut costs by 30%'],
        'search_document',
      );
      const insert = sqlOf(txExecuteRaw.mock.calls[2]);
      expect(insert.values.slice(4, 7)).toEqual([
        [ChunkType.TITLE_ROLE, ChunkType.HIGHLIGHT],
        [0, 1],
        ['Developer at Acme', 'Cut costs by 30%'],
      ]);
    });

    it.each([ProfileItemStatus.DRAFT, ProfileItemStatus.SUPERSEDED])(
      'skips a %s version without calling the model',
      async (status) => {
        prismaService.profileItemVersion.findUnique.mockResolvedValue({
          ...activeVersion,
          status,
        });

        await expect(service.writeChunks(versionId)).resolves.toBe(0);

        expect(chunkGeneratorService.generateChunks).not.toHaveBeenCalled();
        expect(llmProxyService.generateEmbeddings).not.toHaveBeenCalled();
        expect(prismaService.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['superseded', [{ status: ProfileItemStatus.SUPERSEDED }]],
      ['archived', [{ status: ProfileItemStatus.ARCHIVED }]],
      ['deleted', []],
    ])(
      'writes nothing for a version %s during the model call',
      async (_change, rows) => {
        prismaService.profileItemVersion.findUnique.mockResolvedValue(
          activeVersion,
        );
        chunkGeneratorService.generateChunks.mockReturnValue([
          { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
        ]);
        llmProxyService.generateEmbeddings.mockResolvedValue([vector(1)]);
        txQueryRaw.mockResolvedValue(rows);

        await expect(service.writeChunks(versionId)).resolves.toBe(0);

        // Only the advisory lock ran: no delete, no insert.
        expect(txExecuteRaw).toHaveBeenCalledTimes(1);
        expect(sqlOf(txExecuteRaw.mock.calls[0]).text).toContain(
          'pg_advisory_xact_lock',
        );
      },
    );

    it('writes nothing when no chunk has text', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.DESCRIPTION, text: ' ' },
      ]);

      await expect(service.writeChunks(versionId)).resolves.toBe(0);

      expect(llmProxyService.generateEmbeddings).not.toHaveBeenCalled();
      expect(prismaService.$transaction).not.toHaveBeenCalled();
    });

    it('logs an embedding failure without throwing and keeps the old chunks', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
      ]);
      llmProxyService.generateEmbeddings.mockRejectedValue(
        new Error('Embedding generation failed: Bedrock unavailable'),
      );

      await expect(
        service.generateChunkedEmbeddingsAsync(versionId),
      ).resolves.toBeUndefined();

      expect(prismaService.$transaction).not.toHaveBeenCalled();
      expect(loggerService.error).toHaveBeenCalledWith(
        `Failed to write chunked embeddings for version ${versionId}: Embedding generation failed: Bedrock unavailable`,
        expect.any(String),
      );
    });

    it('logs a database failure without throwing', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
      ]);
      llmProxyService.generateEmbeddings.mockResolvedValue([vector(1)]);
      prismaService.$transaction.mockRejectedValue(
        new Error('Connection lost'),
      );

      await expect(
        service.generateChunkedEmbeddingsAsync(versionId),
      ).resolves.toBeUndefined();

      expect(loggerService.error).toHaveBeenCalledWith(
        `Failed to write chunked embeddings for version ${versionId}: Connection lost`,
        expect.any(String),
      );
    });

    it('throws from writeChunks, for callers that handle the failure', async () => {
      prismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );
      chunkGeneratorService.generateChunks.mockReturnValue([
        { type: ChunkType.TITLE_ROLE, text: 'Developer at Acme' },
      ]);
      llmProxyService.generateEmbeddings.mockRejectedValue(
        new Error('Embedding generation failed: Bedrock unavailable'),
      );

      await expect(service.writeChunks(versionId)).rejects.toThrow(
        'Bedrock unavailable',
      );
      expect(loggerService.error).not.toHaveBeenCalled();
    });
  });
});
