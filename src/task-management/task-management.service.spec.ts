import { TaskManagementService } from './task-management.service';
import type { PrismaService } from 'src/database/prisma.service';
import type { LoggerService } from 'src/logger/logger.service';

describe('TaskManagementService.getActiveTaskInfoForSession', () => {
  const prisma = {
    agentTask: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  let service: TaskManagementService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new TaskManagementService(
      prisma as unknown as PrismaService,
      logger as unknown as LoggerService,
    );
  });

  const row = (payload: unknown) => ({
    id: 'task-1',
    auth0_user_id: 'user-1',
    session_id: 'session-1',
    status: 'running',
    payload,
    createdAt: new Date('2026-10-29T10:00:00.000Z'),
    updatedAt: new Date('2026-10-29T10:00:00.000Z'),
  });

  it('names the CV of a run that is still in memory', async () => {
    const dbRow = row({ session_id: 'session-1', context: { cvId: 'cv-1' } });
    prisma.agentTask.create.mockResolvedValue(dbRow);
    prisma.agentTask.findUnique.mockResolvedValue(dbRow);
    const task = await service.createTask('user-1', dbRow.payload as never);
    task.status = 'running';

    const info = await service.getActiveTaskInfoForSession(
      'user-1',
      'session-1',
    );

    expect(info).toMatchObject({
      taskId: 'task-1',
      canReconnect: true,
      cvId: 'cv-1',
    });
  });

  it('names the CV of an interrupted run read from the database', async () => {
    prisma.agentTask.findFirst.mockResolvedValue(
      row({ context: { cvId: 'cv-2' } }),
    );

    const info = await service.getActiveTaskInfoForSession(
      'user-1',
      'session-1',
    );

    expect(info).toMatchObject({
      taskId: 'task-1',
      canReconnect: false,
      cvId: 'cv-2',
    });
  });

  it.each([
    ['no context', { session_id: 'session-1' }],
    ['a string context', { context: 'cv please' }],
    ['a context without a cvId', { context: { jobTitle: 'Engineer' } }],
    ['no payload', null],
  ])('has a null cvId for %s', async (_name, payload) => {
    prisma.agentTask.findFirst.mockResolvedValue(row(payload));

    const info = await service.getActiveTaskInfoForSession(
      'user-1',
      'session-1',
    );

    expect(info?.cvId).toBeNull();
  });
});
