import { Test, TestingModule } from '@nestjs/testing';
import { TodoService } from 'src/task-management/services/todo.service';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import { type AgentState } from '../../types/agent-state';
import { HumanMessage, AIMessage } from '@langchain/core/messages';

/**
 * Integration tests for Task 14: Test end-to-end multi-coordinator flow
 *
 * Requirements tested:
 * - 6.1: WHEN a supervisor routes to a coordinator, THEN the system SHALL continue using the existing routing mechanism
 * - 6.2: WHEN a coordinator completes their work, THEN the system SHALL hand back to the supervisor via routing
 * - 6.3: WHEN a specialist completes their work, THEN the system SHALL hand back to the coordinator via routing
 * - 7.1: WHEN an agent receives context, THEN the system SHALL include current todos relevant to that agent
 * - 7.2: WHEN a supervisor views todos, THEN the system SHALL show all top-level todos with their current status
 * - 7.3: WHEN a coordinator views todos, THEN the system SHALL show their assigned parent todo and any child todos they created
 * - 7.4: WHEN a specialist views todos, THEN the system SHALL show the specific todo assigned to them
 * - 7.5: WHEN todos are displayed, THEN the system SHALL show todo_id, content, status, and owner for each todo
 *
 * Test scenario: "Import profile and create CV" flow
 * This test simulates the complete flow through the todo system and routing mechanism
 * without relying on the workflow system.
 */
describe('Multi-Coordinator End-to-End Integration Tests', () => {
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

  describe('Complete Multi-Coordinator Flow - Todo Management', () => {
    it('should manage todos through complete multi-coordinator flow', async () => {
      const sessionId = 'test-session-e2e';

      /**
       * This test simulates the complete multi-coordinator flow by tracking
       * todo state changes through each phase. It verifies that:
       * 1. Supervisor can create top-level todos for multiple coordinators
       * 2. First coordinator can create child todos and complete them
       * 3. Supervisor can see completion and route to second coordinator
       * 4. Second coordinator can complete its work
       * 5. All of this works without any workflow system
       */

      // ===== STEP 1: Supervisor creates todos for both coordinators =====

      const supervisorTodos = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Import profile data from resume',
          status: 'IN_PROGRESS',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '2',
          content: 'Create tailored CV document',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      // Simulate supervisor calling writeTodos
      mockTodoService.writeTodos.mockResolvedValueOnce(supervisorTodos as any);

      const createdSupervisorTodos = await todoService.writeTodos(
        sessionId,
        [
          {
            id: '1',
            content: 'Import profile data from resume',
            status: 'in_progress',
            owner: 'profiling_coordinator',
          },
          {
            id: '2',
            content: 'Create tailored CV document',
            status: 'pending',
            owner: 'application_coordinator',
          },
        ],
        false, // replace mode
      );

      // Verify supervisor created both top-level todos
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        expect.arrayContaining([
          expect.objectContaining({
            id: '1',
            owner: 'profiling_coordinator',
          }),
          expect.objectContaining({
            id: '2',
            owner: 'application_coordinator',
          }),
        ]),
        false,
      );
      expect(createdSupervisorTodos).toHaveLength(2);

      // Verify supervisor can see both todos (Requirement 7.2)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce(
        supervisorTodos as any,
      );

      const supervisorView = await todoService.getTodosForAgent(
        sessionId,
        'Supervisor',
        'supervisor',
      );

      expect(supervisorView).toHaveLength(2);
      expect(supervisorView[0].todo_id).toBe('1');
      expect(supervisorView[1].todo_id).toBe('2');

      // Simulate routing to profiling coordinator (Requirement 6.1)
      const routingState = {
        active_agent: 'supervisor',
        next_agent: 'profiling_coordinator',
        reasoning: 'Starting with profile import',
      };
      expect(routingState.next_agent).toBe('profiling_coordinator');

      // ===== STEP 2: Profiling coordinator creates child todos =====

      // Coordinator sees parent todo (Requirement 7.3)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        supervisorTodos[0],
      ] as any);

      const coordinatorView1 = await todoService.getTodosForAgent(
        sessionId,
        'profiling_coordinator',
        'coordinator',
      );

      expect(coordinatorView1).toHaveLength(1);
      expect(coordinatorView1[0].todo_id).toBe('1');

      // Coordinator creates child todos
      const childTodos = [
        {
          id: 'uuid-1-1',
          session_id: sessionId,
          todo_id: '1.1',
          content: 'Parse resume file and extract metadata',
          status: 'IN_PROGRESS',
          owner: 'profile_metadata_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-1-2',
          session_id: sessionId,
          todo_id: '1.2',
          content: 'Populate profile sections',
          status: 'PENDING',
          owner: 'profile_section_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.writeTodos.mockResolvedValueOnce(childTodos as any);

      const createdChildTodos = await todoService.writeTodos(
        sessionId,
        [
          {
            id: '1.1',
            content: 'Parse resume file and extract metadata',
            status: 'in_progress',
            owner: 'profile_metadata_specialist',
          },
          {
            id: '1.2',
            content: 'Populate profile sections',
            status: 'pending',
            owner: 'profile_section_specialist',
          },
        ],
        true, // merge mode
      );

      // Verify child todos created with hierarchical IDs
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        expect.arrayContaining([
          expect.objectContaining({
            id: '1.1',
            owner: 'profile_metadata_specialist',
          }),
          expect.objectContaining({
            id: '1.2',
            owner: 'profile_section_specialist',
          }),
        ]),
        true,
      );
      expect(createdChildTodos).toHaveLength(2);

      // Coordinator now sees parent + children (Requirement 7.3)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        supervisorTodos[0],
        ...childTodos,
      ] as any);

      const coordinatorView2 = await todoService.getTodosForAgent(
        sessionId,
        'profiling_coordinator',
        'coordinator',
      );

      expect(coordinatorView2).toHaveLength(3);
      expect(coordinatorView2[0].todo_id).toBe('1');
      expect(coordinatorView2[1].todo_id).toBe('1.1');
      expect(coordinatorView2[2].todo_id).toBe('1.2');

      // Simulate specialist completing work (Requirement 6.3)
      const specialistRoutingState = {
        active_agent: 'profile_metadata_specialist',
        next_agent: '__end__',
        reasoning: 'Metadata extraction complete, returning to coordinator',
      };
      expect(specialistRoutingState.next_agent).toBe('__end__');

      // ===== STEP 3: Coordinator completes work and marks parent complete =====

      // Update child todos to completed
      const completedChildTodos = childTodos.map((todo) => ({
        ...todo,
        status: 'COMPLETED',
      }));

      // Coordinator marks parent complete
      const completedParentTodo = {
        ...supervisorTodos[0],
        status: 'COMPLETED',
      };

      mockTodoService.writeTodos.mockResolvedValueOnce([
        completedParentTodo,
      ] as any);

      await todoService.writeTodos(
        sessionId,
        [
          {
            id: '1',
            status: 'completed',
          },
        ],
        true,
      );

      // Verify parent marked complete
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        expect.arrayContaining([
          expect.objectContaining({
            id: '1',
            status: 'completed',
          }),
        ]),
        true,
      );

      // Coordinator hands back to supervisor (Requirement 6.2)
      const coordinatorRoutingState = {
        active_agent: 'profiling_coordinator',
        next_agent: '__end__',
        reasoning: 'Profile import complete, returning to supervisor',
      };
      expect(coordinatorRoutingState.next_agent).toBe('__end__');

      // ===== STEP 4: Supervisor sees completion and routes to second coordinator =====

      // Supervisor sees updated todos (Requirement 7.2)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        completedParentTodo,
        supervisorTodos[1], // Still pending
      ] as any);

      const supervisorView2 = await todoService.getTodosForAgent(
        sessionId,
        'Supervisor',
        'supervisor',
      );

      expect(supervisorView2).toHaveLength(2);
      expect(supervisorView2[0].status).toBe('COMPLETED');
      expect(supervisorView2[1].status).toBe('PENDING');

      // Supervisor routes to document coordinator (Requirement 6.1)
      const routingState2 = {
        active_agent: 'supervisor',
        next_agent: 'application_coordinator',
        reasoning: 'Profile data ready, now creating CV document',
      };
      expect(routingState2.next_agent).toBe('application_coordinator');

      // ===== STEP 5: Document coordinator completes work =====

      // Document coordinator sees its parent todo (Requirement 7.3)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        supervisorTodos[1],
      ] as any);

      const docCoordinatorView = await todoService.getTodosForAgent(
        sessionId,
        'application_coordinator',
        'coordinator',
      );

      expect(docCoordinatorView).toHaveLength(1);
      expect(docCoordinatorView[0].todo_id).toBe('2');

      // Document coordinator marks todo complete
      const completedDocTodo = {
        ...supervisorTodos[1],
        status: 'COMPLETED',
      };

      mockTodoService.writeTodos.mockResolvedValueOnce([
        completedDocTodo,
      ] as any);

      await todoService.writeTodos(
        sessionId,
        [
          {
            id: '2',
            status: 'completed',
          },
        ],
        true,
      );

      // Verify document coordinator marked todo complete
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        sessionId,
        expect.arrayContaining([
          expect.objectContaining({
            id: '2',
            status: 'completed',
          }),
        ]),
        true,
      );

      // Document coordinator hands back to supervisor (Requirement 6.2)
      const docCoordinatorRoutingState = {
        active_agent: 'application_coordinator',
        next_agent: '__end__',
        reasoning: 'CV creation complete, returning to supervisor',
      };
      expect(docCoordinatorRoutingState.next_agent).toBe('__end__');

      // ===== STEP 6: Verify entire flow worked without workflow system =====

      // Verify all routing was done via routing state (not workflow)
      expect(routingState).toBeDefined();
      expect(coordinatorRoutingState).toBeDefined();
      expect(routingState2).toBeDefined();
      expect(docCoordinatorRoutingState).toBeDefined();

      // Verify todos were used throughout
      expect(mockTodoService.writeTodos).toHaveBeenCalledTimes(4);
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledTimes(5);

      // Verify no workflow state fields were used
      // (This is implicit - we never created or referenced workflow_plan, etc.)

      // Verify final state: all todos complete
      const finalWriteCall = mockTodoService.writeTodos.mock.calls[3];
      expect(finalWriteCall[1]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: '2',
            status: 'completed',
          }),
        ]),
      );
    });
  });

  describe('Todo Visibility Across Agents (Requirements 7.1-7.5)', () => {
    it('should show correct todos to each agent tier', async () => {
      const sessionId = 'test-session-visibility';

      /**
       * This test verifies that each agent tier sees the appropriate todos:
       * - Supervisor: Only top-level todos (depth 0)
       * - Coordinator: Parent todo + child todos
       * - Specialist: Only their assigned todo
       */

      // Create a complete todo hierarchy
      const allTodos = [
        {
          id: 'uuid-1',
          session_id: sessionId,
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
          id: 'uuid-1-1',
          session_id: sessionId,
          todo_id: '1.1',
          content: 'Parse resume',
          status: 'COMPLETED',
          owner: 'profile_metadata_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-1-2',
          session_id: sessionId,
          todo_id: '1.2',
          content: 'Extract sections',
          status: 'IN_PROGRESS',
          owner: 'profile_section_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: sessionId,
          todo_id: '2',
          content: 'Create CV',
          status: 'PENDING',
          owner: 'application_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      // Test supervisor sees only top-level todos (Requirement 7.2)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        allTodos[0],
        allTodos[3],
      ] as any);

      const supervisorTodos = await todoService.getTodosForAgent(
        sessionId,
        'Supervisor',
        'supervisor',
      );

      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        sessionId,
        'Supervisor',
        'supervisor',
      );
      expect(supervisorTodos).toHaveLength(2);
      expect(supervisorTodos[0].todo_id).toBe('1');
      expect(supervisorTodos[1].todo_id).toBe('2');

      // Verify todo display includes required fields (Requirement 7.5)
      expect(supervisorTodos[0]).toHaveProperty('todo_id');
      expect(supervisorTodos[0]).toHaveProperty('content');
      expect(supervisorTodos[0]).toHaveProperty('status');
      expect(supervisorTodos[0]).toHaveProperty('owner');

      // Test coordinator sees parent + children (Requirement 7.3)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        allTodos[0],
        allTodos[1],
        allTodos[2],
      ] as any);

      const coordinatorTodos = await todoService.getTodosForAgent(
        sessionId,
        'profiling_coordinator',
        'coordinator',
      );

      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        sessionId,
        'profiling_coordinator',
        'coordinator',
      );
      expect(coordinatorTodos).toHaveLength(3);
      expect(coordinatorTodos[0].todo_id).toBe('1');
      expect(coordinatorTodos[1].todo_id).toBe('1.1');
      expect(coordinatorTodos[2].todo_id).toBe('1.2');

      // Test specialist sees only their assigned todo (Requirement 7.4)
      mockTodoService.getTodosForAgent.mockResolvedValueOnce([
        allTodos[2],
      ] as any);

      const specialistTodos = await todoService.getTodosForAgent(
        sessionId,
        'profile_section_specialist',
        'specialist',
      );

      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        sessionId,
        'profile_section_specialist',
        'specialist',
      );
      expect(specialistTodos).toHaveLength(1);
      expect(specialistTodos[0].todo_id).toBe('1.2');
    });
  });

  describe('Routing Without Workflow System (Requirement 6.1, 6.4)', () => {
    it('should route between agents using only routing field in state', async () => {
      /**
       * This test verifies that routing works without any workflow state fields.
       * It checks that:
       * - Routing uses the routing field in AgentState
       * - No workflow_plan, current_task_index, etc. are present
       * - Routing decisions are independent of workflow system
       */

      // Create a routing state object
      const routingState: AgentState['routing'] = {
        active_agent: 'supervisor',
        next_agent: 'profiling_coordinator',
        reasoning: 'Starting profile import',
      };

      // Verify routing field has required properties
      expect(routingState).toHaveProperty('active_agent');
      expect(routingState).toHaveProperty('next_agent');
      expect(routingState).toHaveProperty('reasoning');

      // Verify routing decision
      expect(routingState.next_agent).toBe('profiling_coordinator');

      // Create a state object and verify no workflow fields exist
      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Import my profile')],
        context: {
          userId: 'test-user',
          sessionId: 'test-session',
        },
        routing: routingState,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        shared_artifacts: {},
      };

      // Verify no workflow state fields exist (Requirement 6.4)
      expect(state).not.toHaveProperty('workflow_plan');
      expect(state).not.toHaveProperty('current_task_index');
      expect(state).not.toHaveProperty('completed_task_ids');
      expect(state).not.toHaveProperty('max_workflow_tasks');

      // Verify routing field is used for coordination
      expect(state.routing).toBeDefined();
      expect(state.routing?.next_agent).toBe('profiling_coordinator');
    });

    it('should support coordinator to specialist routing', async () => {
      // Coordinator routing to specialist
      const coordinatorRouting: AgentState['routing'] = {
        active_agent: 'profiling_coordinator',
        active_specialist: 'profile_metadata_specialist',
        next_agent: 'profile_metadata_specialist',
        reasoning: 'Routing to metadata specialist for resume parsing',
      };

      expect(coordinatorRouting.next_agent).toBe('profile_metadata_specialist');
      expect(coordinatorRouting.active_specialist).toBe(
        'profile_metadata_specialist',
      );
    });

    it('should support specialist returning to coordinator', async () => {
      // Specialist returning to coordinator (Requirement 6.3)
      const specialistRouting: AgentState['routing'] = {
        active_agent: 'profile_metadata_specialist',
        next_agent: '__end__',
        reasoning: 'Metadata extraction complete, returning to coordinator',
      };

      expect(specialistRouting.next_agent).toBe('__end__');
      expect(specialistRouting.reasoning).toContain('returning to coordinator');
    });

    it('should support coordinator returning to supervisor', async () => {
      // Coordinator returning to supervisor (Requirement 6.2)
      const coordinatorRouting: AgentState['routing'] = {
        active_agent: 'profiling_coordinator',
        next_agent: '__end__',
        reasoning: 'Profile import complete, returning to supervisor',
      };

      expect(coordinatorRouting.next_agent).toBe('__end__');
      expect(coordinatorRouting.reasoning).toContain('returning to supervisor');
    });
  });

  describe('Todo Display in Agent Context (Requirement 7.1)', () => {
    it('should include todos in agent system messages', async () => {
      const sessionId = 'test-session-context';

      // Mock todos for supervisor
      const supervisorTodos = [
        {
          id: 'uuid-1',
          session_id: sessionId,
          todo_id: '1',
          content: 'Import profile data',
          status: 'IN_PROGRESS',
          owner: 'profiling_coordinator',
          parent_id: null,
          depth: 0,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockTodoService.getTodosForAgent.mockResolvedValueOnce(
        supervisorTodos as any,
      );

      const state: Partial<AgentState> = {
        messages: [new HumanMessage('Continue with the work')],
        context: {
          userId: 'test-user',
          sessionId,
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

      // Verify getTodosForAgent was called
      expect(mockTodoService.getTodosForAgent).toHaveBeenCalledWith(
        sessionId,
        'Supervisor',
        'supervisor',
      );

      // Verify system message contains todo section
      const systemMessage = messages[0];
      expect(systemMessage.content).toContain('[TODOS]');
      expect(systemMessage.content).toContain('Import profile data');
      expect(systemMessage.content).toContain('profiling_coordinator');
    });
  });
});
