import { Test, TestingModule } from '@nestjs/testing';
import { TodoService } from 'src/task-management/services/todo.service';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import { type AgentState } from '../../types/agent-state';
import { HumanMessage } from '@langchain/core/messages';

/**
 * Integration tests for Task 10: Verify supervisor can see coordinator todos
 *
 * Requirements tested:
 * - 4.2: WHEN a supervisor agent runs, THEN the system SHALL show all top-level todos (depth 0) in the prompt
 * - 7.2: WHEN a supervisor views todos, THEN the system SHALL show all top-level todos with their current status
 *
 * Test scenarios:
 * 1. Supervisor sees top-level todos created by coordinators
 * 2. Supervisor sees status updates from coordinators
 * 3. Supervisor can route based on todo status
 *
 * Note: These tests focus on the buildAgentMessages utility which is responsible for
 * including todos in the system prompt. This is where todos are fetched and formatted
 * for the supervisor agent.
 */
describe('SupervisorAgentService - Todo Visibility Integration Tests', () => {
  let todoService: jest.Mocked<TodoService>;

  const mockTodoService = {
    writeTodos: jest.fn(),
    getTodos: jest.fn(),
    getTodosForAgent: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: TodoService,
          useValue: mockTodoService,
        },
      ],
    }).compile();

    todoService = module.get(TodoService);
  });

  describe('Supervisor Sees Top-Level Todos', () => {
    it('should include top-level todos in supervisor system message', async () => {
      // Mock top-level todos (depth 0) created by coordinators
      const mockTopLevelTodos = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'IN_PROGRESS',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(
        mockTopLevelTodos as any,
      );

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Continue with the work')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify getTodosForAgent was called with supervisor tier
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        'test-session',
        'Supervisor',
        'supervisor',
      );

      // Verify system message contains todo section
      const systemMessage = messages[0];
      expect(systemMessage.content).toContain('[TODOS]');
      expect(systemMessage.content).toContain('Import profile data');
      expect(systemMessage.content).toContain('Create tailored CV');
      expect(systemMessage.content).toContain('profiling_coordinator');
      expect(systemMessage.content).toContain('application_coordinator');
    });

    it('should only show top-level todos to supervisor, not child todos', async () => {
      // Mock only top-level todos (getTodosForAgent should filter for supervisor)
      const mockTopLevelTodos = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'IN_PROGRESS',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(
        mockTopLevelTodos as any,
      );

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('What is the status?')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify only top-level todos were requested
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        'test-session',
        'Supervisor',
        'supervisor',
      );

      const systemMessage = messages[0];

      // Should contain top-level todos
      expect(systemMessage.content).toContain('1:');
      expect(systemMessage.content).toContain('2:');

      // Should NOT contain child todo IDs like "1.1" or "1.2"
      expect(systemMessage.content).not.toContain('1.1');
      expect(systemMessage.content).not.toContain('1.2');
      expect(systemMessage.content).not.toContain('2.1');
    });
  });

  describe('Supervisor Sees Status Updates', () => {
    it('should show supervisor updated todo status from coordinator', async () => {
      // Mock todos with one completed by coordinator
      const mockTodosWithUpdate = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'COMPLETED', // Coordinator marked this complete
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(
        mockTodosWithUpdate as any,
      );

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Continue')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify supervisor received updated todos
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        'test-session',
        'Supervisor',
        'supervisor',
      );

      // Verify system message shows completed status
      const systemMessage = messages[0];
      expect(systemMessage.content).toContain('[TODOS]');
      expect(systemMessage.content).toContain('Import profile data');
      expect(systemMessage.content).toContain('✓'); // Completed status icon
    });

    it('should show supervisor in_progress status updates', async () => {
      // Mock todos with status changes
      const mockTodosWithProgress = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'COMPLETED',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'IN_PROGRESS', // Coordinator started this
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(
        mockTodosWithProgress as any,
      );

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('What is the status?')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify system message shows both statuses
      const systemMessage = messages[0];
      expect(systemMessage.content).toContain('[TODOS]');
      expect(systemMessage.content).toContain('✓'); // Completed
      expect(systemMessage.content).toContain('⋯'); // In progress
    });
  });

  describe('Supervisor Routes Based on Todo Status', () => {
    it('should provide supervisor with todo status to inform routing decisions', async () => {
      // Mock todos with first one complete
      const mockTodos = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'COMPLETED',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(mockTodos as any);

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Continue')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify supervisor saw the completed todo
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        'test-session',
        'Supervisor',
        'supervisor',
      );

      const systemMessage = messages[0];

      // Verify both todos are visible with their statuses
      expect(systemMessage.content).toContain('Import profile data');
      expect(systemMessage.content).toContain('Create tailored CV');
      expect(systemMessage.content).toContain('✓'); // Completed
      expect(systemMessage.content).toContain('○'); // Pending
    });

    it('should show supervisor all todos complete when workflow is done', async () => {
      // Mock all todos complete
      const mockAllComplete = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'COMPLETED',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'COMPLETED',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(
        mockAllComplete as any,
      );

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Status check')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify supervisor saw all completed todos
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        'test-session',
        'Supervisor',
        'supervisor',
      );

      // Verify system message showed all completed
      const systemMessage = messages[0];
      expect(systemMessage.content).toContain('[TODOS]');

      // Count completed icons - should have 2
      const content =
        typeof systemMessage.content === 'string'
          ? systemMessage.content
          : JSON.stringify(systemMessage.content);
      const completedCount = (content.match(/✓/g) || []).length;
      expect(completedCount).toBe(2);
    });

    it('should show supervisor mixed todo statuses', async () => {
      // Mock scenario with various statuses
      const mockTodos = [
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1',
          content: 'Import profile data',
          status: 'COMPLETED',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '2',
          content: 'Create tailored CV',
          status: 'IN_PROGRESS',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-3',
          session_id: 'test-session',
          todo_id: '3',
          content: 'Review and finalize',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValue(mockTodos as any);

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Continue')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
      };

      const systemPrompt = 'You are a supervisor agent.';
      const messages = await buildAgentMessages(
        systemPrompt,
        state as AgentState,
        'Supervisor',
        'supervisor',
        todoService,
      );

      // Verify supervisor saw all todos
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        'test-session',
        'Supervisor',
        'supervisor',
      );

      const systemMessage = messages[0];

      // Verify all three status icons are present
      expect(systemMessage.content).toContain('✓'); // Completed
      expect(systemMessage.content).toContain('⋯'); // In progress
      expect(systemMessage.content).toContain('○'); // Pending
    });
  });
});
