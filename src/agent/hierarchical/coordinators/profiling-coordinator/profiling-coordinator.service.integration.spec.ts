import { Test, TestingModule } from '@nestjs/testing';
import { ProfilingCoordinatorService } from './profiling-coordinator.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import { ProfileMetadataSpecialistService } from '../../specialists/profile-metadata/profile-metadata-specialist.service';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { DocumentMetadataSpecialistService } from '../../specialists/document-metadata/document-metadata-specialist.service';
import { TodoService } from 'src/task-management/services/todo.service';
import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { type AgentState } from '../../../types/agent-state';
import { MemorySaver } from '@langchain/langgraph';

describe('ProfilingCoordinatorService - Todo Integration Tests', () => {
  let service: ProfilingCoordinatorService;
  let llmProxyService: jest.Mocked<LlmProxyService>;
  let todoService: jest.Mocked<TodoService>;
  let logger: jest.Mocked<LoggerService>;

  // Mock services
  const mockLlmProxyService = {
    getChatModel: jest.fn(),
  };

  const mockProfileMetadataSpecialistService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({
        messages: [new AIMessage('Metadata specialist completed')],
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: '__end__',
          reasoning: 'Metadata extraction complete',
        },
      }),
    }),
  };

  const mockProfileSectionSpecialistService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({
        messages: [new AIMessage('Section specialist completed')],
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: '__end__',
          reasoning: 'Section update complete',
        },
      }),
    }),
  };

  const mockProfileImportSpecialistService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({}),
    }),
  };

  const mockProfileAnalysisSpecialistService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({
        messages: [new AIMessage('Analysis specialist completed')],
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: '__end__',
          reasoning: 'Profile analysis complete',
        },
      }),
    }),
  };

  const mockDocumentMetadataSpecialistService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({
        messages: [new AIMessage('Document metadata specialist completed')],
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: '__end__',
          reasoning: 'Document metadata extraction complete',
        },
      }),
    }),
  };

  const mockTodoService = {
    writeTodos: jest.fn(),
    getTodos: jest.fn(),
    getTodosForAgent: jest.fn(),
  };

  const mockLogger = {
    setPath: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfilingCoordinatorService,
        {
          provide: LlmProxyService,
          useValue: mockLlmProxyService,
        },
        {
          provide: ProfileMetadataSpecialistService,
          useValue: mockProfileMetadataSpecialistService,
        },
        {
          provide: ProfileSectionSpecialistService,
          useValue: mockProfileSectionSpecialistService,
        },
        {
          provide: ProfileImportSpecialistService,
          useValue: mockProfileImportSpecialistService,
        },
        {
          provide: ProfileAnalysisSpecialistService,
          useValue: mockProfileAnalysisSpecialistService,
        },
        {
          provide: DocumentMetadataSpecialistService,
          useValue: mockDocumentMetadataSpecialistService,
        },
        {
          provide: TodoService,
          useValue: mockTodoService,
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    service = module.get<ProfilingCoordinatorService>(
      ProfilingCoordinatorService,
    );
    llmProxyService = module.get(LlmProxyService);
    todoService = module.get(TodoService);
    logger = module.get(LoggerService);
  });

  describe('Creating Child Todos', () => {
    it('should allow coordinator to create child todos under parent', async () => {
      // Mock todo service to return empty todos initially
      mockTodoService.getTodosForAgent.mockResolvedValue([]);

      // Mock LLM response that creates child todos
      const mockLlmResponse = new AIMessage({
        content: `I'll break down the profile import into subtasks.

<tool_calls>
[{
  "name": "todo_write",
  "args": {
    "merge": true,
    "todos": [
      {
        "id": "1.1",
        "content": "Parse resume file",
        "status": "in_progress",
        "owner": "profile_metadata_specialist"
      },
      {
        "id": "1.2",
        "content": "Extract profile sections",
        "status": "pending",
        "owner": "profile_section_specialist"
      }
    ]
  },
  "id": "call_123"
}]
</tool_calls>

<routing>
  <next>profile_metadata_specialist</next>
  <reasoning>Starting with resume parsing</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        bindTools: jest.fn().mockReturnThis(),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      // Mock writeTodos to return the created todos
      mockTodoService.writeTodos.mockResolvedValue([
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Parse resume file',
          status: 'IN_PROGRESS',
          owner: 'profile_metadata_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '1.2',
          content: 'Extract profile sections',
          status: 'PENDING',
          owner: 'profile_section_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      const graph = service.createGraph(
        'test-user-123',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Import my resume')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-1' },
      });

      // Verify writeTodos was called with child todos
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        'test-session',
        expect.arrayContaining([
          expect.objectContaining({
            id: '1.1',
            content: 'Parse resume file',
            status: 'in_progress',
            owner: 'profile_metadata_specialist',
          }),
          expect.objectContaining({
            id: '1.2',
            content: 'Extract profile sections',
            status: 'pending',
            owner: 'profile_section_specialist',
          }),
        ]),
        true, // merge mode
      );

      // Verify routing to specialist
      expect(result.routing?.next_node).toBe('profile_metadata_specialist');
    });
  });

  describe('Updating Todo Status', () => {
    it('should allow coordinator to update todo status', async () => {
      // Mock existing todos
      mockTodoService.getTodosForAgent.mockResolvedValue([
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Parse resume file',
          status: 'IN_PROGRESS',
          owner: 'profile_metadata_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      // Mock LLM response that updates todo status
      const mockLlmResponse = new AIMessage({
        content: `Resume parsing is complete!

<tool_calls>
[{
  "name": "todo_write",
  "args": {
    "merge": true,
    "todos": [
      {
        "id": "1.1",
        "status": "completed"
      }
    ]
  },
  "id": "call_456"
}]
</tool_calls>

<routing>
  <next>__end__</next>
  <reasoning>Task completed, returning to supervisor</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        bindTools: jest.fn().mockReturnThis(),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      // Mock writeTodos to return updated todo
      mockTodoService.writeTodos.mockResolvedValue([
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Parse resume file',
          status: 'COMPLETED',
          owner: 'profile_metadata_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      const graph = service.createGraph(
        'test-user-123',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [
          new HumanMessage('Import my resume'),
          new AIMessage('Resume parsed successfully'),
        ],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-2' },
      });

      // Verify writeTodos was called with status update
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        'test-session',
        expect.arrayContaining([
          expect.objectContaining({
            id: '1.1',
            status: 'completed',
          }),
        ]),
        true, // merge mode
      );

      // Verify routing to end
      expect(result.routing?.next_node).toBe('__end__');
    });
  });

  describe('Marking Parent Complete', () => {
    it('should allow coordinator to mark parent todo complete when all children are done', async () => {
      // Mock existing todos with all children completed
      mockTodoService.getTodosForAgent.mockResolvedValue([
        {
          id: 'uuid-parent',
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
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Parse resume file',
          status: 'COMPLETED',
          owner: 'profile_metadata_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'uuid-2',
          session_id: 'test-session',
          todo_id: '1.2',
          content: 'Extract profile sections',
          status: 'COMPLETED',
          owner: 'profile_section_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      // Mock LLM response that marks parent complete
      const mockLlmResponse = new AIMessage({
        content: `All subtasks are complete! Marking parent todo as complete.

<tool_calls>
[{
  "name": "todo_write",
  "args": {
    "merge": true,
    "todos": [
      {
        "id": "1",
        "status": "completed"
      }
    ]
  },
  "id": "call_789"
}]
</tool_calls>

<routing>
  <next>__end__</next>
  <reasoning>All work complete, returning to supervisor</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        bindTools: jest.fn().mockReturnThis(),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      // Mock writeTodos to return updated parent
      mockTodoService.writeTodos.mockResolvedValue([
        {
          id: 'uuid-parent',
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
      ] as any);

      const graph = service.createGraph(
        'test-user-123',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [
          new HumanMessage('Import my resume'),
          new AIMessage('All subtasks completed'),
        ],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-3' },
      });

      // Verify writeTodos was called to mark parent complete
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        'test-session',
        expect.arrayContaining([
          expect.objectContaining({
            id: '1',
            status: 'completed',
          }),
        ]),
        true, // merge mode
      );

      // Verify routing to end (returning to supervisor)
      expect(result.routing?.next_node).toBe('__end__');
    });
  });

  describe('Routing with Todos', () => {
    it('should verify routing still works correctly with todo system', async () => {
      // Mock empty todos initially
      mockTodoService.getTodosForAgent.mockResolvedValue([]);

      // Mock LLM response that creates todos and routes
      const mockLlmResponse = new AIMessage({
        content: `I'll help you analyze your profile.

<tool_calls>
[{
  "name": "todo_write",
  "args": {
    "merge": true,
    "todos": [
      {
        "id": "1.1",
        "content": "Analyze profile completeness",
        "status": "in_progress",
        "owner": "profile_analysis_specialist"
      }
    ]
  },
  "id": "call_abc"
}]
</tool_calls>

<routing>
  <next>profile_analysis_specialist</next>
  <reasoning>Routing to analysis specialist</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        bindTools: jest.fn().mockReturnThis(),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      // Mock writeTodos
      mockTodoService.writeTodos.mockResolvedValue([
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Analyze profile completeness',
          status: 'IN_PROGRESS',
          owner: 'profile_analysis_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      const graph = service.createGraph(
        'test-user-123',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Analyze my profile')],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'profiling_coordinator',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-4' },
      });

      // Verify routing works
      expect(result.routing?.next_node).toBe('profile_analysis_specialist');
      expect(result.routing?.reasoning).toBe('Routing to analysis specialist');

      // Verify todos were created
      expect(mockTodoService.writeTodos).toHaveBeenCalled();

      // Verify specialist graph was invoked (routing happened)
      expect(
        mockProfileAnalysisSpecialistService.createGraph,
      ).toHaveBeenCalled();
    });

    it('should handle routing back to coordinator after specialist completes', async () => {
      // Mock existing todo
      mockTodoService.getTodosForAgent.mockResolvedValue([
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Analyze profile completeness',
          status: 'IN_PROGRESS',
          owner: 'profile_analysis_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      // Mock specialist completing and returning
      mockProfileAnalysisSpecialistService.createGraph.mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [new AIMessage('Profile analysis complete')],
          routing: {
            active_agent: 'profiling_coordinator',
            next_node: '__end__',
            reasoning: 'Analysis complete, returning to coordinator',
          },
        }),
      });

      // Mock coordinator response after specialist returns
      const mockLlmResponse = new AIMessage({
        content: `Analysis complete! Marking todo as done.

<tool_calls>
[{
  "name": "todo_write",
  "args": {
    "merge": true,
    "todos": [
      {
        "id": "1.1",
        "status": "completed"
      }
    ]
  },
  "id": "call_def"
}]
</tool_calls>

<routing>
  <next>__end__</next>
  <reasoning>Work complete</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
        bindTools: jest.fn().mockReturnThis(),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      // Mock writeTodos
      mockTodoService.writeTodos.mockResolvedValue([
        {
          id: 'uuid-1',
          session_id: 'test-session',
          todo_id: '1.1',
          content: 'Analyze profile completeness',
          status: 'COMPLETED',
          owner: 'profile_analysis_specialist',
          parent_id: '1',
          depth: 1,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ] as any);

      const graph = service.createGraph(
        'test-user-123',
        'test-session',
        'quality',
      );

      // Start with specialist active (simulating return from specialist)
      const initialState: Partial<AgentState> = {
        messages: [
          new HumanMessage('Analyze my profile'),
          new AIMessage('Starting analysis...'),
        ],
        context: {
          userId: 'test-user-123',
          sessionId: 'test-session',
        },
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'profiling_coordinator',
          active_specialist: 'profile_analysis_specialist',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-5' },
      });

      // Verify specialist was called
      expect(
        mockProfileAnalysisSpecialistService.createGraph().invoke,
      ).toHaveBeenCalled();

      // Verify coordinator updated todo status after specialist returned
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        'test-session',
        expect.arrayContaining([
          expect.objectContaining({
            id: '1.1',
            status: 'completed',
          }),
        ]),
        true,
      );

      // Verify final routing
      expect(result.routing?.next_node).toBe('__end__');
    });
  });
});
