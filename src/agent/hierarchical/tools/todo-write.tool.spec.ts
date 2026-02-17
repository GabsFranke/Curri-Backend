import { TodoWriteTool } from './todo-write.tool';
import { TodoService } from '../../../task-management/services/todo.service';
import { Todo, TodoStatus } from '@prisma/client';

describe('TodoWriteTool', () => {
  let tool: TodoWriteTool;
  let mockTodoService: jest.Mocked<TodoService>;
  const sessionId = 'test-session-123';

  beforeEach(() => {
    // Create mock TodoService
    mockTodoService = {
      writeTodos: jest.fn(),
      getTodos: jest.fn(),
      getTodosForAgent: jest.fn(),
    } as any;

    // Create tool instance
    tool = new TodoWriteTool(mockTodoService, sessionId);
  });

  describe('Tool Configuration', () => {
    it('should have correct name', () => {
      expect(tool.name).toBe('write_todo');
    });

    it('should have description', () => {
      expect(tool.description).toBeDefined();
      expect(tool.description.length).toBeGreaterThan(0);
    });

    it('should have schema defined', () => {
      expect(tool.schema).toBeDefined();
    });
  });

  describe('Creating Todos', () => {
    it('should create top-level todos successfully', async () => {
      const mockTodos: Todo[] = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Import profile data',
          status: TodoStatus.IN_PROGRESS,
          owner: 'profiling_coordinator',
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '2',
          content: 'Create CV',
          status: TodoStatus.PENDING,
          owner: 'application_coordinator',
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.writeTodos.mockResolvedValue(mockTodos);

      const result = await tool.func({
        operation: 'replace_all',
        todos: [
          {
            id: '1',
            content: 'Import profile data',
            status: 'in_progress',
            owner: 'profiling_coordinator',
          },
          {
            id: '2',
            content: 'Create CV',
            status: 'pending',
            owner: 'application_coordinator',
          },
        ],
        user_facing_msg: 'Creating a plan to help you',
      });

      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        [
          {
            id: '1',
            content: 'Import profile data',
            status: 'in_progress',
            owner: 'profiling_coordinator',
          },
          {
            id: '2',
            content: 'Create CV',
            status: 'pending',
            owner: 'application_coordinator',
          },
        ],
        'replace_all',
      );

      expect(result).toContain('Successfully replaced all todos');
      expect(result).toContain('Import profile data');
      expect(result).toContain('Create CV');
      expect(result).toContain('Total: 2 todo(s)');
    });

    it('should create child todos with hierarchical IDs', async () => {
      const mockTodos: Todo[] = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Import profile data',
          status: TodoStatus.IN_PROGRESS,
          owner: 'profiling_coordinator',
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '1.1',
          content: 'Parse resume',
          status: TodoStatus.PENDING,
          owner: 'profile_import_specialist',
          details: null,
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.writeTodos.mockResolvedValue(mockTodos);

      const result = await tool.func({
        operation: 'create',
        todos: [
          {
            id: '1.1',
            content: 'Parse resume',
            status: 'pending',
            owner: 'profile_import_specialist',
          },
        ],
        user_facing_msg: 'Creating subtask',
      });

      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        [
          {
            id: '1.1',
            content: 'Parse resume',
            status: 'pending',
            owner: 'profile_import_specialist',
          },
        ],
        'create',
      );

      expect(result).toContain('Successfully created todos');
      expect(result).toContain('Parse resume');
    });
  });

  describe('Updating Todos', () => {
    it('should update todo status only', async () => {
      const mockTodos: Todo[] = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1.1',
          content: 'Parse resume',
          status: TodoStatus.COMPLETED,
          owner: 'profile_import_specialist',
          details: null,
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.writeTodos.mockResolvedValue(mockTodos);

      const result = await tool.func({
        operation: 'update',
        todos: [
          {
            id: '1.1',
            status: 'completed',
          },
        ],
        user_facing_msg: 'Updating status',
      });

      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        [
          {
            id: '1.1',
            content: undefined,
            status: 'completed',
            owner: undefined,
            details: undefined,
          },
        ],
        'update',
      );

      expect(result).toContain('Successfully updated todos');
      expect(result).toContain('✓'); // Completed icon
    });
  });

  describe('Error Handling', () => {
    it('should handle validation errors', async () => {
      const result = await tool.func({
        operation: 'create',
        todos: [], // Empty array should fail validation
      } as any);

      expect(result).toContain('Validation error');
      expect(mockTodoService.writeTodos).not.toHaveBeenCalled();
    });

    it('should handle service errors', async () => {
      mockTodoService.writeTodos.mockRejectedValue(
        new Error('Parent todo not found'),
      );

      const result = await tool.func({
        operation: 'create',
        todos: [
          {
            id: '1.1',
            content: 'Test',
            status: 'pending',
          },
        ],
        user_facing_msg: 'Creating task',
      });

      const parsed = JSON.parse(result);
      expect(parsed.error).toContain('Error: Parent todo not found');
    });

    it('should handle invalid hierarchical ID format', async () => {
      mockTodoService.writeTodos.mockRejectedValue(
        new Error(
          'Invalid todo ID format: abc. Must be hierarchical like "1", "1.1", "1.2.1"',
        ),
      );

      const result = await tool.func({
        operation: 'replace_all',
        todos: [
          {
            id: 'abc',
            content: 'Invalid ID',
            status: 'pending',
          },
        ],
        user_facing_msg: 'Creating task',
      });

      const parsed = JSON.parse(result);
      expect(parsed.error).toContain('Invalid todo ID format');
    });
  });

  describe('Status Icons', () => {
    it('should display correct status icons', async () => {
      const mockTodos: Todo[] = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Pending todo',
          status: TodoStatus.PENDING,
          owner: null,
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '2',
          content: 'In progress todo',
          status: TodoStatus.IN_PROGRESS,
          owner: null,
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-3',
          session_id: sessionId,
          todo_id: '3',
          content: 'Completed todo',
          status: TodoStatus.COMPLETED,
          owner: null,
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-4',
          session_id: sessionId,
          todo_id: '4',
          content: 'Cancelled todo',
          status: TodoStatus.CANCELLED,
          owner: null,
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.writeTodos.mockResolvedValue(mockTodos);

      const result = await tool.func({
        operation: 'replace_all',
        todos: [
          { id: '1', content: 'Pending todo', status: 'pending' },
          { id: '2', content: 'In progress todo', status: 'in_progress' },
          { id: '3', content: 'Completed todo', status: 'completed' },
          { id: '4', content: 'Cancelled todo', status: 'cancelled' },
        ],
        user_facing_msg: 'Creating todos',
      });

      const parsed = JSON.parse(result);
      expect(parsed.summary).toContain('○'); // Pending
      expect(parsed.summary).toContain('⋯'); // In progress
      expect(parsed.summary).toContain('✓'); // Completed
      expect(parsed.summary).toContain('✗'); // Cancelled
    });
  });

  describe('Hierarchical Display', () => {
    it('should indent child todos correctly', async () => {
      const mockTodos: Todo[] = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Parent todo',
          status: TodoStatus.IN_PROGRESS,
          owner: 'coordinator',
          details: null,
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '1.1',
          content: 'Child todo',
          status: TodoStatus.PENDING,
          owner: 'specialist',
          details: null,
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-3',
          session_id: sessionId,
          todo_id: '1.1.1',
          content: 'Grandchild todo',
          status: TodoStatus.PENDING,
          owner: 'specialist',
          details: null,
          parent_id: '1.1',
          depth: 2,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.writeTodos.mockResolvedValue(mockTodos);

      const result = await tool.func({
        operation: 'replace_all',
        todos: [
          {
            id: '1',
            content: 'Parent todo',
            status: 'in_progress',
            owner: 'coordinator',
          },
          {
            id: '1.1',
            content: 'Child todo',
            status: 'pending',
            owner: 'specialist',
          },
          {
            id: '1.1.1',
            content: 'Grandchild todo',
            status: 'pending',
            owner: 'specialist',
          },
        ],
        user_facing_msg: 'Creating hierarchical todos',
      });

      // Check that indentation is present (2 spaces per depth level)
      const parsed = JSON.parse(result);
      expect(parsed.summary).toContain('⋯ 1: Parent todo');
      expect(parsed.summary).toContain('  ○ 1.1: Child todo');
      expect(parsed.summary).toContain('    ○ 1.1.1: Grandchild todo');
    });
  });
});
