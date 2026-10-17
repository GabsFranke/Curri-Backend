import { Test } from '@nestjs/testing';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  let order: string[];

  beforeEach(() => {
    order = [];
    jest.spyOn(PrismaService.prototype, '$connect').mockResolvedValue();
    jest
      .spyOn(PrismaService.prototype, '$disconnect')
      .mockImplementation(() => {
        order.push('disconnect');
        return Promise.resolve();
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('disconnects on app.close() only after the HTTP server closed, so a request still served keeps its pool', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [PrismaService],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    const adapter = app.getHttpAdapter();
    const closeServer = adapter.close.bind(adapter) as () => Promise<void>;
    jest.spyOn(adapter, 'close').mockImplementation(async () => {
      order.push('http-close');
      await closeServer();
    });

    await app.close();

    expect(order).toEqual(['http-close', 'disconnect']);
  });

  it('disconnects in the shutdown hook, never in a destroy hook', async () => {
    const prisma = new PrismaService();

    await prisma.onApplicationShutdown();

    expect(order).toEqual(['disconnect']);
    expect('onModuleDestroy' in prisma).toBe(false);
  });
});
