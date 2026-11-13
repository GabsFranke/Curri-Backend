import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { LoggerService } from '../../logger/logger.service';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';

describe('LangGraphCheckpointerService', () => {
  let order: string[];
  let saver: { setup: jest.Mock; end: jest.Mock };
  let logger: { log: jest.Mock; error: jest.Mock };
  // The PostgresSaver each test set up, with the pool it was built on
  let built: { pool: { options: { connectionString?: string; max?: number } } };

  const compile = (): Promise<TestingModule> =>
    Test.createTestingModule({
      providers: [
        LangGraphCheckpointerService,
        {
          provide: ConfigService,
          useValue: { get: () => 'postgresql://test:test@localhost:5432/db' },
        },
        { provide: LoggerService, useValue: logger },
      ],
    }).compile();

  beforeEach(() => {
    order = [];
    saver = {
      setup: jest.fn().mockResolvedValue(undefined),
      end: jest.fn(() => {
        order.push('pool-end');
        return Promise.resolve();
      }),
    };
    logger = { log: jest.fn(), error: jest.fn() };
    // The real class on a real, lazy pool: only what touches the database is replaced
    jest.spyOn(PostgresSaver.prototype, 'setup').mockImplementation(function (
      this: PostgresSaver,
    ) {
      built = this as unknown as typeof built;
      return saver.setup() as Promise<void>;
    });
    jest
      .spyOn(PostgresSaver.prototype, 'end')
      .mockImplementation(() => saver.end() as Promise<void>);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens its pool with libpq sslmode meanings, so sslmode=require does not verify the Cloud SQL certificate', async () => {
    const service = (await compile()).get(LangGraphCheckpointerService);

    await service.getCheckpointer();

    expect(built.pool.options.connectionString).toBe(
      'postgresql://test:test@localhost:5432/db?uselibpqcompat=true',
    );
  });

  it('caps its pool at 5 connections, below the default of 10', async () => {
    const service = (await compile()).get(LangGraphCheckpointerService);

    await service.getCheckpointer();

    expect(built.pool.options.max).toBe(5);
  });

  it('ends its pool on app.close() only after the HTTP server closed, so an agent chat stream still served keeps it', async () => {
    const app = (await compile()).createNestApplication({ logger: false });
    await app.init();
    await app.get(LangGraphCheckpointerService).getCheckpointer();
    const adapter = app.getHttpAdapter();
    const closeServer = adapter.close.bind(adapter) as () => Promise<void>;
    jest.spyOn(adapter, 'close').mockImplementation(async () => {
      order.push('http-close');
      await closeServer();
    });

    await app.close();

    expect(order).toEqual(['http-close', 'pool-end']);
  });

  it('ends its pool in the shutdown hook, never in a destroy hook', async () => {
    const service = (await compile()).get(LangGraphCheckpointerService);
    await service.getCheckpointer();

    await service.onApplicationShutdown();

    expect(saver.end).toHaveBeenCalledTimes(1);
    expect('onModuleDestroy' in service).toBe(false);
  });

  it('ends nothing when it was never set up', async () => {
    const service = (await compile()).get(LangGraphCheckpointerService);

    await service.onApplicationShutdown();

    expect(saver.setup).not.toHaveBeenCalled();
    expect(saver.end).not.toHaveBeenCalled();
  });

  describe('pruneThread', () => {
    let client: { query: jest.Mock; release: jest.Mock };

    const prune = async (threadId: string) => {
      const service = (await compile()).get(LangGraphCheckpointerService);
      await service.getCheckpointer();
      jest
        .spyOn(built.pool as unknown as { connect: () => unknown }, 'connect')
        .mockResolvedValue(client as never);
      return service.pruneThread(threadId);
    };

    beforeEach(() => {
      client = { query: jest.fn().mockResolvedValue({}), release: jest.fn() };
    });

    it('runs its deletes for the thread in one transaction on its own pool', async () => {
      await prune('curri:session-1');

      const statements = client.query.mock.calls.map(([sql]: [string]) =>
        sql.trim().split(/\s+/).slice(0, 3).join(' '),
      );
      expect(statements).toEqual([
        'BEGIN',
        'DELETE FROM "public".checkpoint_writes',
        'DELETE FROM "public".checkpoints',
        'DELETE FROM "public".checkpoint_blobs',
        'COMMIT',
      ]);
      for (const [, params] of client.query.mock.calls.slice(1, 4) as [
        string,
        string[],
      ][]) {
        expect(params).toEqual(['curri:session-1']);
      }
      expect(client.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back, releases the connection and throws when a delete fails', async () => {
      client.query.mockImplementation((sql: string) =>
        sql.startsWith('DELETE FROM "public".checkpoints')
          ? Promise.reject(new Error('deadlock detected'))
          : Promise.resolve({}),
      );

      await expect(prune('curri:session-1')).rejects.toThrow(
        'deadlock detected',
      );

      const sent = client.query.mock.calls.map(([sql]: [string]) => sql);
      expect(sent[sent.length - 1]).toBe('ROLLBACK');
      expect(sent).not.toContain('COMMIT');
      expect(client.release).toHaveBeenCalledTimes(1);
    });
  });

  it('logs a pool that fails to end, and still resolves', async () => {
    saver.end.mockRejectedValue(new Error('pool gone'));
    const service = (await compile()).get(LangGraphCheckpointerService);
    await service.getCheckpointer();

    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      'Error closing checkpointer connection:',
      'pool gone',
    );
  });
});
