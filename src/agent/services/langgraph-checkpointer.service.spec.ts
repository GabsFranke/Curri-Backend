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
