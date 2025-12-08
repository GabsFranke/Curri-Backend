import { Test, TestingModule } from '@nestjs/testing';
import { TodoRepository } from './todo.repository';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { TodoStatus } from '@prisma/client';

describe('TodoRepository', () => {
  let repository: TodoRepository;
  let prismaService: PrismaService;
  let loggerService: LoggerService;

  const mockPrismaService = {
    todo: {
      create: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
  };

  const mockLoggerService = {
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TodoRepository,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    repository = module.get<TodoRepository>(TodoRepository);
    prismaService = module.get<PrismaService>(PrismaService);
    loggerService = module.get<LoggerService>(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('should create a todo successfully', async () => {
      const createData = {
        sessionId: 'session-123',
        todoId: '1',
        content: 'Test todo',
        status: TodoStatus.PENDING,
        owner: 'test_agent',
        parentId: null,
        depth: 0,
      };

      const expectedTodo = {
        id: 'uuid-123',
        session_id: createData.sessionId,
        todo_id: createData.todoId,
        content: createData.content,
        status: createData.status,
        owner: createData.owner,
        parent_id: createData.parentId,
        depth: createData.depth,
        created_at: new Date(),
        updated_at: new Date(),
      };

      mockPrismaService.todo.upsert.mockResolvedValue(expectedTodo);

      const result = await repository.create(createData);

      expect(result).toEqual(expectedTodo);
      expect(mockPrismaService.todo.upsert).toHaveBeenCalledWith({
        where: {
          session_id_todo_id: {
            session_id: createData.sessionId,
            todo_id: createData.todoId,
          },
        },
        create: {
          session_id: createData.sessionId,
          todo_id: createData.todoId,
          content: createData.content,
          status: createData.status,
          owner: createData.owner,
          parent_id: createData.parentId,
          depth: createData.depth,
        },
        update: {
          content: createData.content,
          status: createData.status,
          owner: createData.owner,
          parent_id: createData.parentId,
          depth: createData.depth,
        },
      });
    });

    it('should log and throw error on create failure', async () => {
      const createData = {
        sessionId: 'session-123',
        todoId: '1',
        content: 'Test todo',
        status: TodoStatus.PENDING,
        depth: 0,
      };

      const error = new Error('Database error');
      mockPrismaService.todo.upsert.mockRejectedValue(error);

      await expect(repository.create(createData)).rejects.toThrow(error);
      expect(mockLoggerService.error).toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should update a todo successfully', async () => {
      const sessionId = 'session-123';
      const todoId = '1';
      const updateData = {
        status: TodoStatus.COMPLETED,
        content: 'Updated content',
      };

      const expectedTodo = {
        id: 'uuid-123',
        session_id: sessionId,
        todo_id: todoId,
        content: updateData.content,
        status: updateData.status,
        owner: 'test_agent',
        parent_id: null,
        depth: 0,
        created_at: new Date(),
        updated_at: new Date(),
      };

      mockPrismaService.todo.update.mockResolvedValue(expectedTodo);

      const result = await repository.update(sessionId, todoId, updateData);

      expect(result).toEqual(expectedTodo);
      expect(mockPrismaService.todo.update).toHaveBeenCalledWith({
        where: {
          session_id_todo_id: {
            session_id: sessionId,
            todo_id: todoId,
          },
        },
        data: {
          content: updateData.content,
          status: updateData.status,
        },
      });
    });
  });

  describe('findBySession', () => {
    it('should find all todos for a session', async () => {
      const sessionId = 'session-123';
      const expectedTodos = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Todo 1',
          status: TodoStatus.PENDING,
          owner: 'agent1',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '1.1',
          content: 'Todo 1.1',
          status: TodoStatus.IN_PROGRESS,
          owner: 'agent2',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockPrismaService.todo.findMany.mockResolvedValue(expectedTodos);

      const result = await repository.findBySession(sessionId);

      expect(result).toEqual(expectedTodos);
      expect(mockPrismaService.todo.findMany).toHaveBeenCalledWith({
        where: {
          session_id: sessionId,
        },
        orderBy: {
          todo_id: 'asc',
        },
      });
    });
  });

  describe('findBySessionAndTodoId', () => {
    it('should find a specific todo', async () => {
      const sessionId = 'session-123';
      const todoId = '1';
      const expectedTodo = {
        id: 'uuid-1',
        session_id: sessionId,
        todo_id: todoId,
        content: 'Todo 1',
        status: TodoStatus.PENDING,
        owner: 'agent1',
        parent_id: null,
        depth: 0,
        created_at: new Date(),
        updated_at: new Date(),
      };

      mockPrismaService.todo.findUnique.mockResolvedValue(expectedTodo);

      const result = await repository.findBySessionAndTodoId(sessionId, todoId);

      expect(result).toEqual(expectedTodo);
      expect(mockPrismaService.todo.findUnique).toHaveBeenCalledWith({
        where: {
          session_id_todo_id: {
            session_id: sessionId,
            todo_id: todoId,
          },
        },
      });
    });

    it('should return null if todo not found', async () => {
      const sessionId = 'session-123';
      const todoId = '1';

      mockPrismaService.todo.findUnique.mockResolvedValue(null);

      const result = await repository.findBySessionAndTodoId(sessionId, todoId);

      expect(result).toBeNull();
    });
  });

  describe('deleteBySession', () => {
    it('should delete all todos for a session', async () => {
      const sessionId = 'session-123';
      mockPrismaService.todo.deleteMany.mockResolvedValue({ count: 5 });

      await repository.deleteBySession(sessionId);

      expect(mockPrismaService.todo.deleteMany).toHaveBeenCalledWith({
        where: {
          session_id: sessionId,
        },
      });
    });
  });

  describe('deleteMany', () => {
    it('should delete specific todos by their IDs', async () => {
      const sessionId = 'session-123';
      const todoIds = ['1', '1.1', '1.2'];
      mockPrismaService.todo.deleteMany.mockResolvedValue({ count: 3 });

      await repository.deleteMany(sessionId, todoIds);

      expect(mockPrismaService.todo.deleteMany).toHaveBeenCalledWith({
        where: {
          session_id: sessionId,
          todo_id: {
            in: todoIds,
          },
        },
      });
    });
  });
});
