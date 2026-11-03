import { Test, TestingModule } from '@nestjs/testing';
import { TodoService, TodoItem } from './todo.service';
import { TodoRepository } from '../repositories/todo.repository';
import { LoggerService } from '../../logger/logger.service';
import { Todo, TodoStatus } from '@prisma/client';

describe('TodoService', () => {
  let service: TodoService;
  let repository: jest.Mocked<TodoRepository>;
  let logger: jest.Mocked<LoggerService>;

  const mockTodo = (
    todoId: string,
    status: TodoStatus = TodoStatus.PENDING,
    owner: string | null = null,
    details: string | null = null,
  ): Todo => ({
    id: `uuid-${todoId}`,
    session_id: 'session-123',
    todo_id: todoId,
    content: `Todo ${todoId}`,
    status,
    owner,
    details,
    parent_id: todoId.includes('.')
      ? todoId.split('.').slice(0, -1).join('.')
      : null,
    depth: todoId.split('.').length - 1,
    created_at: new Date(),
    updated_at: new Date(),
  });

  beforeEach(async () => {
    const mockRepository = {
      create: jest.fn(),
      update: jest.fn(),
      findBySession: jest.fn(),
      findBySessionAndTodoId: jest.fn(),
      deleteBySession: jest.fn(),
      deleteMany: jest.fn(),
    };

    const mockLogger = {
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TodoService,
        { provide: TodoRepository, useValue: mockRepository },
        { provide: LoggerService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<TodoService>(TodoService);
    repository = module.get(TodoRepository);
    logger = module.get(LoggerService);
  });

  describe('writeTodos', () => {
    it('should create new todos in create mode', async () => {
      const todos: TodoItem[] = [
        { id: '1', content: 'First todo', status: 'pending' },
        { id: '2', content: 'Second todo', status: 'in_progress' },
      ];

      // Mock findBySessionAndTodoId to return null (todos don't exist yet)
      repository.findBySessionAndTodoId.mockResolvedValue(null);
      repository.create.mockImplementation(async (data) =>
        mockTodo(data.todoId, data.status),
      );
      // Final call returns the created todos
      repository.findBySession.mockResolvedValueOnce([
        mockTodo('1'),
        mockTodo('2', TodoStatus.IN_PROGRESS),
      ]);

      const result = await service.writeTodos('session-123', todos, 'create');

      expect(repository.create).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(2);
    });

    it('should update existing todos in merge mode', async () => {
      const todos: TodoItem[] = [{ id: '1', status: 'completed' }];

      const existingTodo = mockTodo('1');
      repository.findBySessionAndTodoId.mockResolvedValue(existingTodo);
      repository.update.mockResolvedValue({
        ...existingTodo,
        status: TodoStatus.COMPLETED,
      });
      repository.findBySession.mockResolvedValue([
        { ...existingTodo, status: TodoStatus.COMPLETED },
      ]);

      const result = await service.writeTodos('session-123', todos, 'update');

      expect(repository.deleteMany).not.toHaveBeenCalled();
      expect(repository.update).toHaveBeenCalledWith('session-123', '1', {
        status: TodoStatus.COMPLETED,
      });
      expect(result).toHaveLength(1);
    });

    it('should create child todos with correct parent_id and depth', async () => {
      const todos: TodoItem[] = [
        { id: '1', content: 'Parent', status: 'pending' },
        { id: '1.1', content: 'Child', status: 'pending' },
      ];

      // Mock sequence:
      // 1. Check if '1' exists (for creation) -> null
      // 2. Check if '1.1' exists (for creation) -> null
      // 3. Check if parent '1' exists (for validation of '1.1') -> exists
      repository.findBySessionAndTodoId
        .mockResolvedValueOnce(null) // First todo doesn't exist
        .mockResolvedValueOnce(null) // Second todo doesn't exist
        .mockResolvedValueOnce(mockTodo('1')); // Parent exists for validation

      repository.findBySession.mockResolvedValue([
        mockTodo('1'),
        mockTodo('1.1'),
      ]);

      await service.writeTodos('session-123', todos, 'create');

      expect(repository.create).toHaveBeenCalledTimes(2);

      // Check first call (parent)
      expect(repository.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          todoId: '1',
          parentId: null,
          depth: 0,
        }),
      );

      // Check second call (child)
      expect(repository.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          todoId: '1.1',
          parentId: '1',
          depth: 1,
        }),
      );
    });

    it('should throw error for invalid todo ID format', async () => {
      const todos: TodoItem[] = [
        { id: 'invalid-id', content: 'Bad todo', status: 'pending' },
      ];

      await expect(
        service.writeTodos('session-123', todos, 'create'),
      ).rejects.toThrow('Invalid todo ID format');
    });

    it('should throw error when creating child without parent', async () => {
      const todos: TodoItem[] = [
        { id: '1.1', content: 'Orphan child', status: 'pending' },
      ];

      repository.findBySession.mockResolvedValue([]);
      repository.findBySessionAndTodoId.mockResolvedValue(null);

      await expect(
        service.writeTodos('session-123', todos, 'create'),
      ).rejects.toThrow('Parent todo 1 not found');
    });

    it('tells the model what to do when creating an id that already exists', async () => {
      repository.findBySessionAndTodoId.mockResolvedValue(mockTodo('1'));

      await expect(
        service.writeTodos(
          'session-123',
          [{ id: '1', content: 'Again' }],
          'create',
        ),
      ).rejects.toThrow(
        'Todo 1 already exists. Use operation "update" to change it, or pick a new id.',
      );
    });

    it('tells the model what to do when updating a missing id', async () => {
      repository.findBySessionAndTodoId.mockResolvedValue(null);

      await expect(
        service.writeTodos(
          'session-123',
          [{ id: '7', status: 'completed' }],
          'update',
        ),
      ).rejects.toThrow(
        'Todo 7 not found. Use operation "create" to add it first, or call read_todo',
      );
    });

    it('says how to fix a missing parent and a bad id', async () => {
      repository.findBySessionAndTodoId.mockResolvedValue(null);

      await expect(
        service.writeTodos(
          'session-123',
          [{ id: '2.1', content: 'Orphan' }],
          'create',
        ),
      ).rejects.toThrow('Create todo 2 first');
      await expect(
        service.writeTodos(
          'session-123',
          [{ id: 'x', content: 'Bad' }],
          'create',
        ),
      ).rejects.toThrow('Use numbers separated by dots');
    });

    it('should throw error when creating new todo without content', async () => {
      const todos: TodoItem[] = [{ id: '1', status: 'pending' }];

      repository.findBySession.mockResolvedValue([]);
      repository.findBySessionAndTodoId.mockResolvedValue(null);

      await expect(
        service.writeTodos('session-123', todos, 'create'),
      ).rejects.toThrow('Content required for new todo');
    });

    it('should cascade status updates to all children when parent status changes', async () => {
      const todos: TodoItem[] = [{ id: '1', status: 'completed' }];

      const existingParent = mockTodo('1', TodoStatus.IN_PROGRESS);
      const existingChild1 = mockTodo('1.1', TodoStatus.IN_PROGRESS);
      const existingChild2 = mockTodo('1.2', TodoStatus.PENDING);
      const existingGrandchild = mockTodo('1.1.1', TodoStatus.IN_PROGRESS);

      // Mock for findBySessionAndTodoId (checking if todo exists)
      repository.findBySessionAndTodoId.mockResolvedValue(existingParent);

      // Mock for findBySession (getting all todos for cascading)
      repository.findBySession.mockResolvedValueOnce([
        existingParent,
        existingChild1,
        existingChild2,
        existingGrandchild,
      ]);

      // Mock for final findBySession (returning updated todos)
      repository.findBySession.mockResolvedValueOnce([
        { ...existingParent, status: TodoStatus.COMPLETED },
        { ...existingChild1, status: TodoStatus.COMPLETED },
        { ...existingChild2, status: TodoStatus.COMPLETED },
        { ...existingGrandchild, status: TodoStatus.COMPLETED },
      ]);

      repository.update.mockResolvedValue(undefined as any);

      await service.writeTodos('session-123', todos, 'update');

      // Verify parent was updated
      expect(repository.update).toHaveBeenCalledWith('session-123', '1', {
        status: TodoStatus.COMPLETED,
      });

      // Verify all children were cascaded
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.1', {
        status: TodoStatus.COMPLETED,
      });
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.2', {
        status: TodoStatus.COMPLETED,
      });
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.1.1', {
        status: TodoStatus.COMPLETED,
      });

      // Total: 1 parent update + 3 children updates = 4 calls
      expect(repository.update).toHaveBeenCalledTimes(4);
    });

    it('should cascade status to direct children only, not siblings', async () => {
      const todos: TodoItem[] = [{ id: '1.1', status: 'completed' }];

      const parent = mockTodo('1', TodoStatus.IN_PROGRESS);
      const child11 = mockTodo('1.1', TodoStatus.IN_PROGRESS);
      const child12 = mockTodo('1.2', TodoStatus.IN_PROGRESS);
      const grandchild = mockTodo('1.1.1', TodoStatus.IN_PROGRESS);

      repository.findBySessionAndTodoId.mockResolvedValue(child11);

      // Mock for cascading (first findBySession call)
      repository.findBySession.mockResolvedValueOnce([
        parent,
        child11,
        child12,
        grandchild,
      ]);

      // Mock for auto-complete check (second findBySession call)
      repository.findBySession.mockResolvedValueOnce([
        parent,
        { ...child11, status: TodoStatus.COMPLETED },
        child12,
        grandchild,
      ]);

      // Mock for final result (third findBySession call)
      repository.findBySession.mockResolvedValueOnce([
        parent,
        { ...child11, status: TodoStatus.COMPLETED },
        child12, // Should NOT be updated
        { ...grandchild, status: TodoStatus.COMPLETED },
      ]);

      repository.update.mockResolvedValue(undefined as any);

      const result = await service.writeTodos('session-123', todos, 'update');

      // Verify 1.1 was updated
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.1', {
        status: TodoStatus.COMPLETED,
      });

      // Verify 1.1.1 was cascaded
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.1.1', {
        status: TodoStatus.COMPLETED,
      });

      // Verify 1.2 was NOT updated (it's a sibling, not a child)
      expect(repository.update).not.toHaveBeenCalledWith(
        'session-123',
        '1.2',
        expect.anything(),
      );

      // Total: 1 direct update + 1 child cascade = 2 calls
      expect(repository.update).toHaveBeenCalledTimes(2);

      // Verify result is returned correctly
      expect(result).toHaveLength(4);
    });

    it('should cascade even when updating other fields alongside status', async () => {
      const todos: TodoItem[] = [
        { id: '1', content: 'Updated content', status: 'completed' },
      ];

      const existingParent = mockTodo('1', TodoStatus.IN_PROGRESS);
      const existingChild = mockTodo('1.1', TodoStatus.PENDING);

      repository.findBySessionAndTodoId.mockResolvedValue(existingParent);

      // First call for cascading
      repository.findBySession.mockResolvedValueOnce([
        existingParent,
        existingChild,
      ]);

      // Second call for final result
      repository.findBySession.mockResolvedValueOnce([
        {
          ...existingParent,
          content: 'Updated content',
          status: TodoStatus.COMPLETED,
        },
        { ...existingChild, status: TodoStatus.COMPLETED },
      ]);

      repository.update.mockResolvedValue(undefined as any);

      await service.writeTodos('session-123', todos, 'update');

      // Parent update + child cascade = 2 calls
      expect(repository.update).toHaveBeenCalledTimes(2);
      expect(repository.update).toHaveBeenCalledWith('session-123', '1', {
        content: 'Updated content',
        status: TodoStatus.COMPLETED,
      });
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.1', {
        status: TodoStatus.COMPLETED,
      });
    });

    it('should handle cascading when parent has no children', async () => {
      const todos: TodoItem[] = [{ id: '1', status: 'completed' }];

      const existingParent = mockTodo('1', TodoStatus.IN_PROGRESS);

      repository.findBySessionAndTodoId.mockResolvedValue(existingParent);
      repository.findBySession.mockResolvedValueOnce([existingParent]);
      repository.findBySession.mockResolvedValueOnce([
        { ...existingParent, status: TodoStatus.COMPLETED },
      ]);

      repository.update.mockResolvedValue(undefined as any);

      await service.writeTodos('session-123', todos, 'update');

      // Only parent should be updated
      expect(repository.update).toHaveBeenCalledTimes(1);
      expect(repository.update).toHaveBeenCalledWith('session-123', '1', {
        status: TodoStatus.COMPLETED,
      });
    });

    it('should cascade cancelled status to children', async () => {
      const todos: TodoItem[] = [{ id: '1', status: 'cancelled' }];

      const existingParent = mockTodo('1', TodoStatus.IN_PROGRESS);
      const existingChild = mockTodo('1.1', TodoStatus.IN_PROGRESS);

      repository.findBySessionAndTodoId.mockResolvedValue(existingParent);
      repository.findBySession.mockResolvedValueOnce([
        existingParent,
        existingChild,
      ]);
      repository.findBySession.mockResolvedValueOnce([
        { ...existingParent, status: TodoStatus.CANCELLED },
        { ...existingChild, status: TodoStatus.CANCELLED },
      ]);

      repository.update.mockResolvedValue(undefined as any);

      await service.writeTodos('session-123', todos, 'update');

      expect(repository.update).toHaveBeenCalledWith('session-123', '1', {
        status: TodoStatus.CANCELLED,
      });
      expect(repository.update).toHaveBeenCalledWith('session-123', '1.1', {
        status: TodoStatus.CANCELLED,
      });
      expect(repository.update).toHaveBeenCalledTimes(2);
    });
  });

  describe('getTodos', () => {
    it('should return todos sorted hierarchically', async () => {
      const unsortedTodos = [
        mockTodo('2'),
        mockTodo('1.1'),
        mockTodo('1'),
        mockTodo('1.2'),
      ];

      repository.findBySession.mockResolvedValue(unsortedTodos);

      const result = await service.getTodos('session-123');

      expect(result.map((t) => t.todo_id)).toEqual(['1', '1.1', '1.2', '2']);
    });

    it('should handle complex hierarchical sorting', async () => {
      const unsortedTodos = [
        mockTodo('2.1'),
        mockTodo('1.2.1'),
        mockTodo('1'),
        mockTodo('1.1'),
        mockTodo('2'),
        mockTodo('1.2'),
      ];

      repository.findBySession.mockResolvedValue(unsortedTodos);

      const result = await service.getTodos('session-123');

      expect(result.map((t) => t.todo_id)).toEqual([
        '1',
        '1.1',
        '1.2',
        '1.2.1',
        '2',
        '2.1',
      ]);
    });
  });

  describe('getTodosForAgent', () => {
    it('should return only top-level todos for supervisor', async () => {
      const todos = [
        mockTodo('1'),
        mockTodo('1.1'),
        mockTodo('1.2'),
        mockTodo('2'),
      ];

      repository.findBySession.mockResolvedValue(todos);

      const result = await service.getTodosForAgent(
        'session-123',
        'supervisor',
        'supervisor',
      );

      expect(result).toHaveLength(2);
      expect(result.map((t) => t.todo_id)).toEqual(['1', '2']);
    });

    it('should return parent and children for coordinator', async () => {
      const todos = [
        mockTodo('1', TodoStatus.PENDING, 'profiling_coordinator'),
        mockTodo('1.1', TodoStatus.PENDING, 'specialist_1'),
        mockTodo('1.2', TodoStatus.PENDING, 'specialist_2'),
        mockTodo('2', TodoStatus.PENDING, 'application_coordinator'),
        mockTodo('2.1', TodoStatus.PENDING, 'specialist_3'),
      ];

      repository.findBySession.mockResolvedValue(todos);

      const result = await service.getTodosForAgent(
        'session-123',
        'profiling_coordinator',
        'coordinator',
      );

      expect(result).toHaveLength(3);
      expect(result.map((t) => t.todo_id)).toEqual(['1', '1.1', '1.2']);
    });

    it('should return only assigned todo for specialist', async () => {
      const todos = [
        mockTodo('1', TodoStatus.PENDING, 'coordinator'),
        mockTodo('1.1', TodoStatus.PENDING, 'specialist_1'),
        mockTodo('1.2', TodoStatus.PENDING, 'specialist_2'),
      ];

      repository.findBySession.mockResolvedValue(todos);

      const result = await service.getTodosForAgent(
        'session-123',
        'specialist_1',
        'specialist',
      );

      expect(result).toHaveLength(1);
      expect(result[0].todo_id).toBe('1.1');
    });

    it('should return empty array if coordinator has no assigned parent', async () => {
      const todos = [mockTodo('1', TodoStatus.PENDING, 'other_coordinator')];

      repository.findBySession.mockResolvedValue(todos);

      const result = await service.getTodosForAgent(
        'session-123',
        'profiling_coordinator',
        'coordinator',
      );

      expect(result).toHaveLength(0);
    });
  });

  describe('deriveParentId', () => {
    it('should return null for top-level todos', () => {
      const service = new TodoService(repository, logger);
      expect(service['deriveParentId']('1')).toBeNull();
      expect(service['deriveParentId']('2')).toBeNull();
    });

    it('should derive parent ID correctly', () => {
      const service = new TodoService(repository, logger);
      expect(service['deriveParentId']('1.1')).toBe('1');
      expect(service['deriveParentId']('1.2')).toBe('1');
      expect(service['deriveParentId']('1.2.3')).toBe('1.2');
    });
  });

  describe('calculateDepth', () => {
    it('should calculate depth correctly', () => {
      const service = new TodoService(repository, logger);
      expect(service['calculateDepth']('1')).toBe(0);
      expect(service['calculateDepth']('1.1')).toBe(1);
      expect(service['calculateDepth']('1.2.3')).toBe(2);
      expect(service['calculateDepth']('1.2.3.4')).toBe(3);
    });
  });

  describe('validateTodoId', () => {
    it('should accept valid hierarchical IDs', () => {
      const service = new TodoService(repository, logger);
      expect(() => service['validateTodoId']('1')).not.toThrow();
      expect(() => service['validateTodoId']('1.1')).not.toThrow();
      expect(() => service['validateTodoId']('1.2.3')).not.toThrow();
    });

    it('should reject invalid formats', () => {
      const service = new TodoService(repository, logger);
      expect(() => service['validateTodoId']('a')).toThrow(
        'Invalid todo ID format',
      );
      expect(() => service['validateTodoId']('1.a')).toThrow(
        'Invalid todo ID format',
      );
      expect(() => service['validateTodoId']('1.')).toThrow(
        'Invalid todo ID format',
      );
      expect(() => service['validateTodoId']('.1')).toThrow(
        'Invalid todo ID format',
      );
    });
  });
});
