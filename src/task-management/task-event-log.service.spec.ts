import type { PrismaService } from 'src/database/prisma.service';
import type { LoggerService } from 'src/logger/logger.service';
import { TaskEventLogService } from './task-event-log.service';

describe('TaskEventLogService timers', () => {
  const prisma = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
    agentTask: { findMany: jest.fn() },
  };
  const logger = { log: jest.fn(), warn: jest.fn() };
  let service: TaskEventLogService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new TaskEventLogService(
      prisma as unknown as PrismaService,
      logger as unknown as LoggerService,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  it('starts three timers and stops them all on destroy', () => {
    jest.useFakeTimers();
    service.onModuleInit();
    expect(jest.getTimerCount()).toBe(3);

    service.onModuleDestroy();

    expect(jest.getTimerCount()).toBe(0);
  });

  it('never holds the process open with a timer', () => {
    service.onModuleInit();

    const timers = (service as unknown as { timers: NodeJS.Timeout[] }).timers;

    expect(timers).toHaveLength(3);
    expect(timers.every((t) => !t.hasRef())).toBe(true);
  });

  it('runs no query on a tick while nothing is tracked and nobody reads', async () => {
    jest.useFakeTimers();
    service.onModuleInit();

    await jest.advanceTimersByTimeAsync(1000);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.agentTask.findMany).not.toHaveBeenCalled();
  });

  it('completes every reader on shutdown', () => {
    const first = jest.fn();
    const second = jest.fn();
    service.tail('task-1', 0).subscribe({ complete: first });
    service.tail('task-2', 0).subscribe({ complete: second });

    service.beforeApplicationShutdown();

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
