import type { PrismaService } from '../../../database/prisma.service';
import {
  EMBEDDING_MODEL_ID,
  type LlmProxyService,
} from '../../../llm-proxy/llm-proxy.service';
import {
  PhraseEmbeddingService,
  phraseKey,
  vectorFromText,
  vectorToText,
} from './phrase-embedding.service';

/** A distinct, recognizable vector per phrase. */
const vectorOf = (phrase: string): number[] => [phrase.length, 1];

describe('PhraseEmbeddingService', () => {
  let cached: Map<string, number[]>;
  let prisma: { $queryRaw: jest.Mock; $executeRaw: jest.Mock };
  let llmProxy: { generateEmbeddings: jest.Mock };
  let service: PhraseEmbeddingService;

  beforeEach(() => {
    cached = new Map();
    prisma = {
      $queryRaw: jest.fn(
        (_strings: TemplateStringsArray, ...values: unknown[]) => {
          const phrases = values[2] as string[];
          return Promise.resolve(
            phrases
              .filter((phrase) => cached.has(phrase))
              .map((phrase) => ({
                phrase,
                embedding: vectorToText(cached.get(phrase)!),
              })),
          );
        },
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    llmProxy = {
      generateEmbeddings: jest.fn((texts: string[]) =>
        Promise.resolve(texts.map(vectorOf)),
      ),
    };
    service = new PhraseEmbeddingService(
      prisma as unknown as PrismaService,
      llmProxy as unknown as LlmProxyService,
    );
  });

  it('keys a phrase trimmed with whitespace collapsed, keeping its case', () => {
    expect(phraseKey('  Node.js \n  or   Deno ')).toBe('Node.js or Deno');
    expect(phraseKey('AWS')).not.toBe(phraseKey('aws'));
  });

  it('round-trips the pgvector text form', () => {
    expect(vectorToText([0.5, -1, 2e-7])).toBe('[0.5,-1,2e-7]');
    expect(vectorFromText('[0.5,-1,2e-7]')).toEqual([0.5, -1, 2e-7]);
  });

  it('serves hits from the cache and embeds only the misses, in input order', async () => {
    cached.set('React', [9, 9]);

    const vectors = await service.embed(
      ['React', ' Go ', 'React', 'Go'],
      'search_query',
    );

    expect(vectors).toEqual([[9, 9], vectorOf('Go'), [9, 9], vectorOf('Go')]);
    const [, inputType, model, phrases] = prisma.$queryRaw.mock.calls[0];
    expect([inputType, model, phrases]).toEqual([
      'search_query',
      EMBEDDING_MODEL_ID,
      ['React', 'Go'],
    ]);
    expect(llmProxy.generateEmbeddings).toHaveBeenCalledTimes(1);
    expect(llmProxy.generateEmbeddings).toHaveBeenCalledWith(
      ['Go'],
      'search_query',
    );
  });

  it('stores the misses with ON CONFLICT DO NOTHING', async () => {
    await service.embed(['Kafka'], 'search_document');

    const [strings, ...values] = prisma.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join('?')).toContain(
      'ON CONFLICT (phrase, input_type, model) DO NOTHING',
    );
    expect(values).toEqual([
      'search_document',
      EMBEDDING_MODEL_ID,
      ['Kafka'],
      [vectorToText(vectorOf('Kafka'))],
    ]);
  });

  it('makes no embedding call when every phrase is cached', async () => {
    cached.set('Python', [1, 2]);

    await expect(service.embed(['Python'], 'search_query')).resolves.toEqual([
      [1, 2],
    ]);
    expect(llmProxy.generateEmbeddings).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('embeds misses in one call per 96 phrases', async () => {
    const phrases = Array.from(
      { length: 200 },
      (_v, index) => `skill ${index}`,
    );

    const vectors = await service.embed(phrases, 'search_query');

    expect(
      llmProxy.generateEmbeddings.mock.calls.map(
        ([texts]: [string[]]) => texts.length,
      ),
    ).toEqual([96, 96, 8]);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
    expect(vectors).toEqual(phrases.map(vectorOf));
  });

  it('touches nothing for an empty list and rejects an empty phrase', async () => {
    await expect(service.embed([], 'search_query')).resolves.toEqual([]);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    await expect(
      service.embed(['React', '  '], 'search_query'),
    ).rejects.toThrow('Cannot embed an empty phrase');
  });
});
