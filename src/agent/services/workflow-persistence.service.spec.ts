import { Test, TestingModule } from '@nestjs/testing';
import { WorkflowPersistenceService } from './workflow-persistence.service';
import { PrismaService } from '../../database/prisma.service';
import { WorkflowTask } from '../types/agent-state';
import { WorkflowSessionStatus, WorkflowTaskStatus } from '@prisma/client';

describe('WorkflowPersistenceService', () => {
  let service: WorkflowPersistenceService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    workflowSession: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    workflowTask: {
      upsert: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkflowPersistenceService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<WorkflowPersistenceService>(
      WorkflowPersistenceService,
    );
    prismaService = module.get<PrismaService>(PrismaService);

    // Reset mocks
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('loadWorkflow', () => {
    it('should return null when no active workflow exists', async () => {
      mockPrismaService.workflowSession.findFirst.mockResolvedValue(null);

      const result = await service.loadWorkflow('session-123');

      expect(result).toBeNull();
      expect(mockPrismaService.workflowSession.findFirst).toHaveBeenCalledWith({
        where: {
          chat_session_id: 'session-123',
          status: WorkflowSessionStatus.ACTIVE,
        },
        include: {
          tasks: {
            orderBy: {
              task_index: 'asc',
            },
          },
        },
      });
    });

    it('should load and convert workflow tasks correctly', async () => {
      const mockWorkflowSession = {
        id: 'workflow-123',
        chat_session_id: 'session-123',
        status: WorkflowSessionStatus.ACTIVE,
        tasks: [
          {
            id: 'task-1',
            task_index: 0,
            task_id: '1',
            depth: 0,
            tier: 'SUPERVISOR',
            agent: 'supervisor',
            description: 'Main task',
            status: WorkflowTaskStatus.IN_PROGRESS,
            result: null,
            goal: 'Complete the workflow',
            context: 'User requested help',
            constraints: 'Must finish in 5 minutes',
          },
        ],
      };

      mockPrismaService.workflowSession.findFirst.mockResolvedValue(
        mockWorkflowSession,
      );

      const result = await service.loadWorkflow('session-123');

      expect(result).toEqual({
        sessionId: 'workflow-123',
        tasks: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'supervisor',
            agent: 'supervisor',
            description: 'Main task',
            status: 'in_progress',
            result: null,
            goal: 'Complete the workflow',
            context: 'User requested help',
            constraints: 'Must finish in 5 minutes',
          },
        ],
      });
    });

    it('should handle database errors gracefully', async () => {
      mockPrismaService.workflowSession.findFirst.mockRejectedValue(
        new Error('Database error'),
      );

      const result = await service.loadWorkflow('session-123');

      expect(result).toBeNull();
    });
  });

  describe('saveWorkflow', () => {
    it('should create new workflow session and save tasks', async () => {
      const tasks: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'supervisor',
          agent: 'supervisor',
          description: 'Main task',
          status: 'in_progress',
        },
      ];

      const mockSession = {
        id: 'workflow-123',
        chat_session_id: 'session-123',
        status: WorkflowSessionStatus.ACTIVE,
      };

      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          workflowSession: {
            findUnique: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockResolvedValue(mockSession),
          },
          workflowTask: {
            upsert: jest.fn().mockResolvedValue({}),
          },
        });
      });

      const result = await service.saveWorkflow('session-123', tasks);

      expect(result).toBe('workflow-123');
      expect(mockPrismaService.$transaction).toHaveBeenCalled();
    });

    it('should handle database errors gracefully', async () => {
      const tasks: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'supervisor',
          agent: 'supervisor',
          description: 'Main task',
          status: 'in_progress',
        },
      ];

      mockPrismaService.$transaction.mockRejectedValue(
        new Error('Database error'),
      );

      const result = await service.saveWorkflow('session-123', tasks);

      expect(result).toBeNull();
    });
  });

  describe('completeWorkflow', () => {
    it('should mark workflow as completed', async () => {
      mockPrismaService.workflowSession.update.mockResolvedValue({
        id: 'workflow-123',
        status: WorkflowSessionStatus.COMPLETED,
      });

      const result = await service.completeWorkflow('workflow-123');

      expect(result).toBe(true);
      expect(mockPrismaService.workflowSession.update).toHaveBeenCalledWith({
        where: { id: 'workflow-123' },
        data: {
          status: WorkflowSessionStatus.COMPLETED,
          completed_at: expect.any(Date),
        },
      });
    });

    it('should handle database errors gracefully', async () => {
      mockPrismaService.workflowSession.update.mockRejectedValue(
        new Error('Database error'),
      );

      const result = await service.completeWorkflow('workflow-123');

      expect(result).toBe(false);
    });
  });

  describe('abandonWorkflow', () => {
    it('should mark workflow as abandoned', async () => {
      mockPrismaService.workflowSession.update.mockResolvedValue({
        id: 'workflow-123',
        status: WorkflowSessionStatus.ABANDONED,
      });

      const result = await service.abandonWorkflow('workflow-123');

      expect(result).toBe(true);
      expect(mockPrismaService.workflowSession.update).toHaveBeenCalledWith({
        where: { id: 'workflow-123' },
        data: {
          status: WorkflowSessionStatus.ABANDONED,
          completed_at: expect.any(Date),
        },
      });
    });

    it('should handle database errors gracefully', async () => {
      mockPrismaService.workflowSession.update.mockRejectedValue(
        new Error('Database error'),
      );

      const result = await service.abandonWorkflow('workflow-123');

      expect(result).toBe(false);
    });
  });
});
