import { TodoFormatter } from './todo-formatter.util';
import { Todo, TodoStatus } from '@prisma/client';

describe('TodoFormatter', () => {
  // Helper function to create mock todos
  const createMockTodo = (
    todoId: string,
    content: string,
    status: TodoStatus,
    owner: string | null = null,
    parentId: string | null = null,
    details: string | null = null,
  ): Todo => {
    const depth = todoId.split('.').length - 1;
    return {
      id: `uuid-${todoId}`,
      session_id: 'test-session',
      todo_id: todoId,
      content,
      status,
      owner,
      details,
      parent_id: parentId,
      depth,
      created_at: new Date(),
      updated_at: new Date(),
    };
  };

  describe('formatForSupervisor', () => {
    it('should return empty string when no todos provided', () => {
      const result = TodoFormatter.formatForSupervisor([]);
      expect(result).toBe('');
    });

    it('should format top-level todos with correct status icons', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1',
          'Import profile data',
          TodoStatus.IN_PROGRESS,
          'profiling_coordinator',
        ),
        createMockTodo(
          '2',
          'Create tailored CV',
          TodoStatus.PENDING,
          'application_coordinator',
        ),
        createMockTodo(
          '3',
          'Generate PDF',
          TodoStatus.COMPLETED,
          'pdf_specialist',
        ),
      ];

      const result = TodoFormatter.formatForSupervisor(todos);

      expect(result).toContain('[TODOS]');
      expect(result).toContain(
        '⋯ 1: Import profile data [profiling_coordinator]',
      );
      expect(result).toContain(
        '○ 2: Create tailored CV [application_coordinator]',
      );
      expect(result).toContain('✓ 3: Generate PDF [pdf_specialist]');
    });

    it('should format todos without owner when owner is null', () => {
      const todos: Todo[] = [
        createMockTodo('1', 'Some task', TodoStatus.PENDING, null),
      ];

      const result = TodoFormatter.formatForSupervisor(todos);

      expect(result).toContain('○ 1: Some task');
      expect(result).not.toContain('[null]');
      expect(result).not.toContain('[]');
    });

    it('should show cancelled status with correct icon', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1',
          'Cancelled task',
          TodoStatus.CANCELLED,
          'some_agent',
        ),
      ];

      const result = TodoFormatter.formatForSupervisor(todos);

      expect(result).toContain('✗ 1: Cancelled task [some_agent]');
    });
  });

  describe('formatForCoordinator', () => {
    it('should return empty string when no todos provided', () => {
      const result = TodoFormatter.formatForCoordinator(
        [],
        'profiling_coordinator',
      );
      expect(result).toBe('');
    });

    it('should format parent todo and its children with proper indentation', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1',
          'Import profile data',
          TodoStatus.IN_PROGRESS,
          'profiling_coordinator',
        ),
        createMockTodo(
          '1.1',
          'Parse resume file',
          TodoStatus.COMPLETED,
          'profile_import_specialist',
          '1',
        ),
        createMockTodo(
          '1.2',
          'Populate sections',
          TodoStatus.IN_PROGRESS,
          'profile_section_specialist',
          '1',
        ),
        createMockTodo(
          '1.3',
          'Validate data',
          TodoStatus.PENDING,
          'validation_specialist',
          '1',
        ),
      ];

      const result = TodoFormatter.formatForCoordinator(
        todos,
        'profiling_coordinator',
      );

      expect(result).toContain('[TODOS]');
      expect(result).toContain(
        '⋯ 1: Import profile data [profiling_coordinator]',
      );
      expect(result).toContain(
        '  ✓ 1.1: Parse resume file [profile_import_specialist]',
      );
      expect(result).toContain(
        '  ⋯ 1.2: Populate sections [profile_section_specialist]',
      );
      expect(result).toContain(
        '  ○ 1.3: Validate data [validation_specialist]',
      );
    });

    it('should only show todos for the specified coordinator', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1',
          'Import profile data',
          TodoStatus.IN_PROGRESS,
          'profiling_coordinator',
        ),
        createMockTodo(
          '1.1',
          'Parse resume file',
          TodoStatus.COMPLETED,
          'profile_import_specialist',
          '1',
        ),
        createMockTodo(
          '2',
          'Create CV',
          TodoStatus.PENDING,
          'application_coordinator',
        ),
        createMockTodo(
          '2.1',
          'Design layout',
          TodoStatus.PENDING,
          'layout_specialist',
          '2',
        ),
      ];

      const result = TodoFormatter.formatForCoordinator(
        todos,
        'profiling_coordinator',
      );

      expect(result).toContain('1: Import profile data');
      expect(result).toContain('1.1: Parse resume file');
      expect(result).not.toContain('2: Create CV');
      expect(result).not.toContain('2.1: Design layout');
    });

    it('should handle coordinator with no assigned parent todo', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1',
          'Some task',
          TodoStatus.PENDING,
          'other_coordinator',
        ),
      ];

      const result = TodoFormatter.formatForCoordinator(
        todos,
        'profiling_coordinator',
      );

      expect(result).toBe('');
    });

    it('should handle parent todo with no children', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1',
          'Import profile data',
          TodoStatus.IN_PROGRESS,
          'profiling_coordinator',
        ),
      ];

      const result = TodoFormatter.formatForCoordinator(
        todos,
        'profiling_coordinator',
      );

      expect(result).toContain('[TODOS]');
      expect(result).toContain(
        '⋯ 1: Import profile data [profiling_coordinator]',
      );
      // Should not have any indented children
      const lines = result.split('\n');
      expect(lines.length).toBe(2); // [TODOS] + parent todo
    });
  });

  describe('formatForSpecialist', () => {
    it('should return empty string when no todos provided', () => {
      const result = TodoFormatter.formatForSpecialist(
        [],
        'profile_import_specialist',
      );
      expect(result).toBe('');
    });

    it('should format only the assigned todo for the specialist', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1.1',
          'Parse resume file',
          TodoStatus.IN_PROGRESS,
          'profile_import_specialist',
          '1',
        ),
      ];

      const result = TodoFormatter.formatForSpecialist(
        todos,
        'profile_import_specialist',
      );

      expect(result).toContain('[TODOS]');
      expect(result).toContain(
        '  ⋯ 1.1: Parse resume file [profile_import_specialist]',
      );
    });

    it('should show correct indentation for nested specialist todo', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1.2.3',
          'Deep nested task',
          TodoStatus.PENDING,
          'deep_specialist',
          '1.2',
        ),
      ];

      const result = TodoFormatter.formatForSpecialist(
        todos,
        'deep_specialist',
      );

      expect(result).toContain('[TODOS]');
      // Depth 2 = 4 spaces of indentation
      expect(result).toContain(
        '    ○ 1.2.3: Deep nested task [deep_specialist]',
      );
    });

    it('should not show todos assigned to other specialists', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1.1',
          'Parse resume file',
          TodoStatus.IN_PROGRESS,
          'profile_import_specialist',
          '1',
        ),
        createMockTodo(
          '1.2',
          'Populate sections',
          TodoStatus.PENDING,
          'profile_section_specialist',
          '1',
        ),
      ];

      const result = TodoFormatter.formatForSpecialist(
        todos,
        'profile_import_specialist',
      );

      expect(result).toContain('1.1: Parse resume file');
      expect(result).not.toContain('1.2: Populate sections');
    });

    it('should handle specialist with no assigned todo', () => {
      const todos: Todo[] = [
        createMockTodo(
          '1.1',
          'Some task',
          TodoStatus.PENDING,
          'other_specialist',
          '1',
        ),
      ];

      const result = TodoFormatter.formatForSpecialist(
        todos,
        'profile_import_specialist',
      );

      expect(result).toBe('');
    });
  });

  describe('status icons', () => {
    it('should use correct icon for each status', () => {
      const pendingTodo = createMockTodo('1', 'Pending', TodoStatus.PENDING);
      const inProgressTodo = createMockTodo(
        '2',
        'In Progress',
        TodoStatus.IN_PROGRESS,
      );
      const completedTodo = createMockTodo(
        '3',
        'Completed',
        TodoStatus.COMPLETED,
      );
      const cancelledTodo = createMockTodo(
        '4',
        'Cancelled',
        TodoStatus.CANCELLED,
      );

      const pendingResult = TodoFormatter.formatForSupervisor([pendingTodo]);
      const inProgressResult = TodoFormatter.formatForSupervisor([
        inProgressTodo,
      ]);
      const completedResult = TodoFormatter.formatForSupervisor([
        completedTodo,
      ]);
      const cancelledResult = TodoFormatter.formatForSupervisor([
        cancelledTodo,
      ]);

      expect(pendingResult).toContain('○ 1: Pending');
      expect(inProgressResult).toContain('⋯ 2: In Progress');
      expect(completedResult).toContain('✓ 3: Completed');
      expect(cancelledResult).toContain('✗ 4: Cancelled');
    });
  });

  describe('indentation', () => {
    it('should have no indentation for depth 0', () => {
      const todo = createMockTodo('1', 'Top level', TodoStatus.PENDING);
      const result = TodoFormatter.formatForSupervisor([todo]);

      // Should start with icon, not spaces
      expect(result).toContain('\n○ 1: Top level');
    });

    it('should have 2 spaces indentation for depth 1', () => {
      const todo = createMockTodo(
        '1.1',
        'Child level',
        TodoStatus.PENDING,
        'specialist',
        '1',
      );
      const result = TodoFormatter.formatForSpecialist([todo], 'specialist');

      expect(result).toContain('\n  ○ 1.1: Child level');
    });

    it('should have 4 spaces indentation for depth 2', () => {
      const todo = createMockTodo(
        '1.1.1',
        'Grandchild level',
        TodoStatus.PENDING,
        'specialist',
        '1.1',
      );
      const result = TodoFormatter.formatForSpecialist([todo], 'specialist');

      expect(result).toContain('\n    ○ 1.1.1: Grandchild level');
    });
  });
});
