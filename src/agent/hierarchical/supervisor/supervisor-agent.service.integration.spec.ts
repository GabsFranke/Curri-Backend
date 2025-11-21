import { Test, TestingModule } from '@nestjs/testing';
import { SupervisorAgentService } from './supervisor-agent.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import { DocumentCoordinatorService } from '../coordinators/document-coordinator/document-coordinator.service';
import { ProfilingCoordinatorService } from '../coordinators/profiling-coordinator/profiling-coordinator.service';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { type AgentState } from '../../types/agent-state';
import { MemorySaver } from '@langchain/langgraph';

describe('SupervisorAgentService - Workflow Creation Integration Tests', () => {
  let service: SupervisorAgentService;
  let llmProxyService: jest.Mocked<LlmProxyService>;
  let logger: jest.Mocked<LoggerService>;

  // Mock services
  const mockLlmProxyService = {
    getChatModel: jest.fn(),
  };

  const mockDocumentCoordinatorService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({}),
    }),
  };

  const mockProfilingCoordinatorService = {
    createGraph: jest.fn().mockReturnValue({
      invoke: jest.fn().mockResolvedValue({}),
    }),
  };

  const mockLangGraphCheckpointerService = {
    getCheckpointer: jest.fn().mockResolvedValue(new MemorySaver()), // Use in-memory checkpointer for tests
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
        SupervisorAgentService,
        {
          provide: LlmProxyService,
          useValue: mockLlmProxyService,
        },
        {
          provide: DocumentCoordinatorService,
          useValue: mockDocumentCoordinatorService,
        },
        {
          provide: ProfilingCoordinatorService,
          useValue: mockProfilingCoordinatorService,
        },
        {
          provide: LangGraphCheckpointerService,
          useValue: mockLangGraphCheckpointerService,
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    service = module.get<SupervisorAgentService>(SupervisorAgentService);
    llmProxyService = module.get(LlmProxyService);
    logger = module.get(LoggerService);
  });

  describe('Single-Task Workflow Creation', () => {
    it('should create a workflow with a single task', async () => {
      // Mock LLM response with single-task workflow
      const mockLlmResponse = new AIMessage({
        content: `I'll help you create a CV!

<workflow>
  <task agent="document_coordinator" description="Create CV from profile data" />
</workflow>

<routing>
  <next>document_coordinator</next>
  <reasoning>Starting CV creation workflow</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      // Create graph and invoke
      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Create a CV for me')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-1' },
      });

      // Verify workflow was created
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(1);

      // Verify task structure
      const task = result.workflow_plan[0];
      expect(task.index).toBe(0);
      expect(task.id).toBe('1');
      expect(task.depth).toBe(0);
      expect(task.tier).toBe('coordinator');
      expect(task.agent).toBe('document_coordinator');
      expect(task.description).toBe('Create CV from profile data');
      expect(task.status).toBe('in_progress');

      // Verify current_task_index is set
      expect(result.current_task_index).toBe(0);

      // Verify message was cleaned (workflow XML stripped)
      const lastMessage = result.messages[result.messages.length - 1];
      expect(lastMessage.content).not.toContain('<workflow>');
      expect(lastMessage.content).not.toContain('<routing>');
      expect(lastMessage.content).toContain("I'll help you create a CV!");
    });
  });

  describe('Multi-Task Workflow Creation', () => {
    it('should create a workflow with 2 tasks', async () => {
      const mockLlmResponse = new AIMessage({
        content: `I'll help you import your resume and create a CV! Here's my plan:
1. Import your resume to build your profile
2. Create a CV using your profile data

<workflow>
  <task agent="profiling_coordinator" description="Import resume and build profile" />
  <task agent="document_coordinator" description="Create CV from profile data" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting workflow with resume import</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Import my resume and create a CV')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-2' },
      });

      // Verify workflow was created with 2 tasks
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(2);

      // Verify first task
      const task1 = result.workflow_plan[0];
      expect(task1.index).toBe(0);
      expect(task1.id).toBe('1');
      expect(task1.depth).toBe(0);
      expect(task1.tier).toBe('coordinator');
      expect(task1.agent).toBe('profiling_coordinator');
      expect(task1.description).toBe('Import resume and build profile');
      expect(task1.status).toBe('in_progress'); // First task is in_progress

      // Verify second task
      const task2 = result.workflow_plan[1];
      expect(task2.index).toBe(1);
      expect(task2.id).toBe('2');
      expect(task2.depth).toBe(0);
      expect(task2.tier).toBe('coordinator');
      expect(task2.agent).toBe('document_coordinator');
      expect(task2.description).toBe('Create CV from profile data');
      expect(task2.status).toBe('pending'); // Second task is pending

      // Verify current_task_index
      expect(result.current_task_index).toBe(0);

      // Verify message was cleaned
      const lastMessage = result.messages[result.messages.length - 1];
      expect(lastMessage.content).not.toContain('<workflow>');
      expect(lastMessage.content).not.toContain('<routing>');
    });

    it('should create a workflow with 3 tasks', async () => {
      const mockLlmResponse = new AIMessage({
        content: `I'll help you optimize your profile and create a tailored CV! Here's what I'll do:
1. Analyze your current profile
2. Enhance your profile with AI suggestions
3. Generate a CV tailored to the job

<workflow>
  <task agent="profiling_coordinator" description="Analyze profile completeness" />
  <task agent="profiling_coordinator" description="Enhance profile with AI suggestions" />
  <task agent="document_coordinator" description="Create tailored CV" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting workflow with profile analysis</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Optimize my profile and create a CV')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-3' },
      });

      // Verify workflow was created with 3 tasks
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(3);

      // Verify all tasks have correct structure
      expect(result.workflow_plan[0].id).toBe('1');
      expect(result.workflow_plan[0].status).toBe('in_progress');
      expect(result.workflow_plan[1].id).toBe('2');
      expect(result.workflow_plan[1].status).toBe('pending');
      expect(result.workflow_plan[2].id).toBe('3');
      expect(result.workflow_plan[2].status).toBe('pending');

      // Verify all tasks have depth 0 (top-level)
      result.workflow_plan.forEach((task: any) => {
        expect(task.depth).toBe(0);
      });
    });
  });

  describe('Workflow State Visibility', () => {
    it('should include workflow state in next turn after creation', async () => {
      // First turn: Create workflow
      const mockLlmResponse1 = new AIMessage({
        content: `I'll help you with that!

<workflow>
  <task agent="profiling_coordinator" description="Import resume" />
  <task agent="document_coordinator" description="Create CV" />
</workflow>

<routing>
  <next>__end__</next>
  <reasoning>Workflow created, waiting for user confirmation</reasoning>
</routing>`,
      });

      // Second turn: Should see workflow state
      const mockLlmResponse2 = new AIMessage({
        content: `Continuing with the workflow...

<routing>
  <next>__end__</next>
  <reasoning>Acknowledged, ready to proceed</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest
          .fn()
          .mockResolvedValueOnce(mockLlmResponse1)
          .mockResolvedValue(mockLlmResponse2), // Use mockResolvedValue for all subsequent calls
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      // First invocation
      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Import resume and create CV')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const config = { configurable: { thread_id: 'test-thread-4' } };
      const result1 = await graph.invoke(initialState, config);

      // Verify workflow was created
      expect(result1.workflow_plan).toBeDefined();
      expect(result1.workflow_plan).toHaveLength(2);

      // Second invocation with workflow state
      const stateWithWorkflow: Partial<AgentState> = {
        ...result1,
        messages: [...result1.messages, new HumanMessage('Continue')],
      };

      const result2 = await graph.invoke(stateWithWorkflow, config);

      // Verify workflow state was passed through
      expect(result2.workflow_plan).toBeDefined();
      expect(result2.workflow_plan).toHaveLength(2);

      // Verify LLM was called with workflow state in system message
      // The buildAgentMessages utility should have included [WORKFLOW STATE] section
      const llmCalls = mockLlm.invoke.mock.calls;
      expect(llmCalls.length).toBe(2);

      // Second call should have workflow state in system message
      const secondCallMessages = llmCalls[1][0];
      const systemMessage = secondCallMessages[0];
      expect(systemMessage.content).toContain('[WORKFLOW STATE]');
      expect(systemMessage.content).toContain('Progress: Task');
      expect(systemMessage.content).toContain('Import resume');
      expect(systemMessage.content).toContain('Create CV');
    });
  });

  describe('Backward Compatibility (No Workflow XML)', () => {
    it('should work without workflow XML (conversational response)', async () => {
      const mockLlmResponse = new AIMessage({
        content: `I'd be happy to help! What kind of CV would you like to create?`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Hello')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-5' },
      });

      // Verify no workflow was created
      expect(result.workflow_plan).toBeUndefined();

      // Verify message is present
      const lastMessage = result.messages[result.messages.length - 1];
      expect(lastMessage.content).toBe(
        "I'd be happy to help! What kind of CV would you like to create?",
      );
    });

    it('should work with routing but no workflow', async () => {
      const mockLlmResponse = new AIMessage({
        content: `I'll help you create a CV!

<routing>
  <next>document_coordinator</next>
  <reasoning>User wants to create a CV</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Create a CV')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-6' },
      });

      // Verify no workflow was created
      expect(result.workflow_plan).toBeUndefined();

      // Verify routing still works
      expect(result.routing?.active_agent).toBe('document_coordinator');

      // Verify message was cleaned
      const lastMessage = result.messages[result.messages.length - 1];
      expect(lastMessage.content).not.toContain('<routing>');
      expect(lastMessage.content).toContain("I'll help you create a CV!");
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty workflow block gracefully', async () => {
      const mockLlmResponse = new AIMessage({
        content: `I'll help you!

<workflow>
</workflow>

<routing>
  <next>document_coordinator</next>
  <reasoning>Proceeding</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Help me')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-7' },
      });

      // Empty workflow should not create workflow_plan
      expect(result.workflow_plan).toBeUndefined();
    });

    it('should handle workflow with invalid tasks (missing attributes)', async () => {
      const mockLlmResponse = new AIMessage({
        content: `Creating workflow...

<workflow>
  <task description="Missing agent attribute" />
  <task agent="document_coordinator" description="Valid task" />
</workflow>

<routing>
  <next>document_coordinator</next>
  <reasoning>Proceeding with valid task</reasoning>
</routing>`,
      });

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue(mockLlmResponse),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as any);

      const graph = await service.createGraph(
        'test-user-123',
        'test-session-456',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Create workflow')],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'supervisor',
          next_node: undefined,
          reasoning: undefined,
        },
        shared_artifacts: {},
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await graph.invoke(initialState, {
        configurable: { thread_id: 'test-thread-8' },
      });

      // Should only create workflow with valid task
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(1);
      expect(result.workflow_plan[0].agent).toBe('document_coordinator');
      expect(result.workflow_plan[0].description).toBe('Valid task');
    });
  });
});
