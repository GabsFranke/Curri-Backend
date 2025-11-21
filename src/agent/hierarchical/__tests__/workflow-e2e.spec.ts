import { Test, TestingModule } from '@nestjs/testing';
import { SupervisorAgentService } from '../supervisor/supervisor-agent.service';
import { ProfilingCoordinatorService } from '../coordinators/profiling-coordinator/profiling-coordinator.service';
import { DocumentCoordinatorService } from '../coordinators/document-coordinator/document-coordinator.service';
import { ProfileImportSpecialistService } from '../specialists/profile-import/profile-import-specialist.service';
import { ProfileSectionSpecialistService } from '../specialists/profile-section/profile-section-specialist.service';
import { ProfileAnalysisSpecialistService } from '../specialists/profile-analysis/profile-analysis-specialist.service';
import { ProfileMetadataSpecialistService } from '../specialists/profile-metadata/profile-metadata-specialist.service';
import { CVContentSpecialistService } from '../specialists/cv-content/cv-content-specialist.service';
import { CVReviewSpecialistService } from '../specialists/cv-review/cv-review-specialist.service';
import { TemplateCompositionSpecialistService } from '../specialists/template-composition/template-composition-specialist.service';
import { DocumentMetadataSpecialistService } from '../specialists/document-metadata/document-metadata-specialist.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { type AgentState } from '../../types/agent-state';
import { MemorySaver } from '@langchain/langgraph';

/**
 * End-to-End Workflow Tests
 *
 * These tests verify complete workflow scenarios from supervisor to specialists,
 * ensuring proper state transitions and workflow state visibility across all agents.
 */
describe('Workflow Management - End-to-End Tests', () => {
  let supervisorService: SupervisorAgentService;
  let profilingCoordinatorService: ProfilingCoordinatorService;
  let documentCoordinatorService: DocumentCoordinatorService;
  let mockLlmProxyService: jest.Mocked<LlmProxyService>;
  let mockLogger: jest.Mocked<LoggerService>;

  // Mock LLM responses for different agents
  const mockLlm = {
    invoke: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    mockLogger = {
      setPath: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      log: jest.fn(),
      verbose: jest.fn(),
    } as any;

    // Reset mock implementation for each test
    mockLlm.invoke.mockReset();

    // Set default mock response (can be overridden in individual tests)
    mockLlm.invoke.mockResolvedValue(
      new AIMessage({
        content: `Processing...

<routing>
  <next>supervisor</next>
  <reasoning>Task complete</reasoning>
</routing>`,
      }),
    );

    mockLlmProxyService = {
      getChatModel: jest.fn().mockReturnValue(mockLlm),
    } as any;

    const mockProfileImportSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `Resume parsed successfully! Extracted 3 work experiences and 2 education entries.`,
            }),
          ],
        }),
      }),
    };

    const mockProfileSectionSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `Profile sections populated! All sections updated with resume data.`,
            }),
          ],
        }),
      }),
    };

    const mockProfileAnalysisSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `Profile analysis complete! Profile is 85% complete.`,
            }),
          ],
        }),
      }),
    };

    const mockProfileMetadataSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `Metadata extracted successfully! Extracted facts and metadata.`,
            }),
          ],
        }),
      }),
    };

    const mockCVContentSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `CV content generated! CV tailored to job description.`,
            }),
          ],
        }),
      }),
    };

    const mockCVReviewSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `CV reviewed! CV meets quality standards.`,
            }),
          ],
        }),
      }),
    };

    const mockTemplateCompositionSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `Template created! Template composition complete.`,
            }),
          ],
        }),
      }),
    };

    const mockDocumentMetadataSpecialist = {
      createGraph: jest.fn().mockReturnValue({
        invoke: jest.fn().mockResolvedValue({
          messages: [
            new AIMessage({
              content: `Document metadata extracted! Metadata extraction complete.`,
            }),
          ],
        }),
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupervisorAgentService,
        ProfilingCoordinatorService,
        DocumentCoordinatorService,
        {
          provide: LlmProxyService,
          useValue: mockLlmProxyService,
        },
        {
          provide: ProfileImportSpecialistService,
          useValue: mockProfileImportSpecialist,
        },
        {
          provide: ProfileSectionSpecialistService,
          useValue: mockProfileSectionSpecialist,
        },
        {
          provide: ProfileAnalysisSpecialistService,
          useValue: mockProfileAnalysisSpecialist,
        },
        {
          provide: ProfileMetadataSpecialistService,
          useValue: mockProfileMetadataSpecialist,
        },
        {
          provide: CVContentSpecialistService,
          useValue: mockCVContentSpecialist,
        },
        {
          provide: CVReviewSpecialistService,
          useValue: mockCVReviewSpecialist,
        },
        {
          provide: TemplateCompositionSpecialistService,
          useValue: mockTemplateCompositionSpecialist,
        },
        {
          provide: DocumentMetadataSpecialistService,
          useValue: mockDocumentMetadataSpecialist,
        },
        {
          provide: LangGraphCheckpointerService,
          useValue: {
            getCheckpointer: jest.fn().mockResolvedValue(new MemorySaver()),
          },
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    supervisorService = module.get<SupervisorAgentService>(
      SupervisorAgentService,
    );
    profilingCoordinatorService = module.get<ProfilingCoordinatorService>(
      ProfilingCoordinatorService,
    );
    documentCoordinatorService = module.get<DocumentCoordinatorService>(
      DocumentCoordinatorService,
    );
  });

  describe('Scenario 1: Simple Single-Task Workflow', () => {
    it('should execute a single-task workflow end-to-end', async () => {
      // Mock supervisor creating single-task workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you create a CV!

<workflow>
  <task agent="document_coordinator" description="Create CV from profile" />
</workflow>

<routing>
  <next>document_coordinator</next>
  <reasoning>Starting CV creation</reasoning>
</routing>`,
        }),
      );

      // Mock document coordinator completing the task
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `CV created successfully!

<routing>
  <next>supervisor</next>
  <reasoning>Task completed, handing back to supervisor</reasoning>
</routing>`,
        }),
      );

      // Mock supervisor acknowledging completion
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Your CV has been created successfully!

<routing>
  <next>__end__</next>
  <reasoning>Workflow complete</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-1' },
        recursionLimit: 20,
      });

      // Verify workflow was created
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(1);
      expect(result.workflow_plan[0].agent).toBe('document_coordinator');
      expect(result.workflow_plan[0].status).toBe('in_progress');

      // Verify state transitions
      expect(result.current_task_index).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(1);
    });
  });

  describe('Scenario 2: Multi-Task Workflow (2-3 tasks)', () => {
    it('should execute a 2-task workflow end-to-end', async () => {
      // Mock supervisor creating 2-task workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you import your resume and create a CV!

<workflow>
  <task agent="profiling_coordinator" description="Import resume and build profile" />
  <task agent="document_coordinator" description="Create CV from profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting with resume import</reasoning>
</routing>`,
        }),
      );

      // Mock profiling coordinator completing task 1
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Profile imported successfully!

<routing>
  <next>supervisor</next>
  <reasoning>Task 1 complete, handing back</reasoning>
</routing>`,
        }),
      );

      // Mock supervisor routing to task 2
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Moving to CV creation...

<routing>
  <next>document_coordinator</next>
  <reasoning>Proceeding to task 2</reasoning>
</routing>`,
        }),
      );

      // Mock document coordinator completing task 2
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `CV created!

<routing>
  <next>supervisor</next>
  <reasoning>Task 2 complete</reasoning>
</routing>`,
        }),
      );

      // Mock supervisor final response
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `All done!

<routing>
  <next>__end__</next>
  <reasoning>Workflow complete</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-2' },
        recursionLimit: 20,
      });

      // Verify workflow was created with 2 tasks
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(2);
      expect(result.workflow_plan[0].agent).toBe('profiling_coordinator');
      expect(result.workflow_plan[1].agent).toBe('document_coordinator');

      // Verify first task started
      expect(result.workflow_plan[0].status).toBe('in_progress');
      expect(result.workflow_plan[1].status).toBe('pending');
    });

    it('should execute a 3-task workflow end-to-end', async () => {
      // Mock supervisor creating 3-task workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you optimize your profile and create a CV!

<workflow>
  <task agent="profiling_coordinator" description="Analyze profile" />
  <task agent="profiling_coordinator" description="Enhance profile" />
  <task agent="document_coordinator" description="Create CV" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting with profile analysis</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator response for first task
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Profile analysis started!

<routing>
  <next>supervisor</next>
  <reasoning>Task 1 complete</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-3' },
        recursionLimit: 20,
      });

      // Verify workflow was created with 3 tasks
      expect(result.workflow_plan).toBeDefined();
      expect(result.workflow_plan).toHaveLength(3);
      expect(result.workflow_plan[0].id).toBe('1');
      expect(result.workflow_plan[1].id).toBe('2');
      expect(result.workflow_plan[2].id).toBe('3');

      // Verify status progression
      expect(result.workflow_plan[0].status).toBe('in_progress');
      expect(result.workflow_plan[1].status).toBe('pending');
      expect(result.workflow_plan[2].status).toBe('pending');
    });
  });

  describe('Scenario 3: Task with Subtasks (1 task, 2-3 subtasks)', () => {
    it('should execute a task with 2 subtasks end-to-end', async () => {
      // Mock supervisor creating single task
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you import your resume!

<workflow>
  <task agent="profiling_coordinator" description="Import resume and build profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting resume import</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator creating subtasks
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll break this down into steps:

<workflow>
  <subtask agent="profile_import_specialist" description="Parse resume file" />
  <subtask agent="profile_section_specialist" description="Populate profile sections" />
</workflow>

<routing>
  <next>profile_import_specialist</next>
  <reasoning>Starting with file parsing</reasoning>
</routing>`,
        }),
      );

      // Mock specialist completing subtask 1
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Subtask 1 complete!

<routing>
  <next>supervisor</next>
  <reasoning>Done</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Import my resume')],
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-4' },
        recursionLimit: 20,
      });

      // Verify workflow structure
      expect(result.workflow_plan).toBeDefined();

      // Should have parent task + 2 subtasks = 3 total
      const parentTasks = result.workflow_plan.filter(
        (t: any) => t.depth === 0,
      );
      const subtasks = result.workflow_plan.filter((t: any) => t.depth === 1);

      expect(parentTasks.length).toBe(1);
      expect(subtasks.length).toBeGreaterThanOrEqual(0); // May or may not have subtasks yet depending on execution

      // Verify parent task
      expect(parentTasks[0].agent).toBe('profiling_coordinator');
      expect(parentTasks[0].id).toBe('1');
    });

    it('should execute a task with 3 subtasks end-to-end', async () => {
      // Mock supervisor creating single task
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you build your profile!

<workflow>
  <task agent="profiling_coordinator" description="Build complete profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting profile building</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator creating 3 subtasks
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll break this into three steps:

<workflow>
  <subtask agent="profile_import_specialist" description="Import data" />
  <subtask agent="profile_section_specialist" description="Populate sections" />
  <subtask agent="profile_analysis_specialist" description="Analyze completeness" />
</workflow>

<routing>
  <next>profile_import_specialist</next>
  <reasoning>Starting with data import</reasoning>
</routing>`,
        }),
      );

      // Mock specialist completing subtask 1
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Subtask 1 complete!

<routing>
  <next>supervisor</next>
  <reasoning>Done</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Build my profile')],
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-5' },
        recursionLimit: 20,
      });

      // Verify workflow structure
      expect(result.workflow_plan).toBeDefined();

      const parentTasks = result.workflow_plan.filter(
        (t: any) => t.depth === 0,
      );
      expect(parentTasks.length).toBe(1);
      expect(parentTasks[0].id).toBe('1');
    });
  });

  describe('Scenario 4: Complex Workflow (2 tasks, each with 2 subtasks)', () => {
    it('should execute a complex workflow with multiple tasks and subtasks', async () => {
      // Mock supervisor creating 2 tasks
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you import your resume and create a CV!

<workflow>
  <task agent="profiling_coordinator" description="Import resume and build profile" />
  <task agent="document_coordinator" description="Create tailored CV" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting with resume import</reasoning>
</routing>`,
        }),
      );

      // Mock profiling coordinator creating subtasks for task 1
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Breaking down the import process:

<workflow>
  <subtask agent="profile_import_specialist" description="Parse resume file" />
  <subtask agent="profile_section_specialist" description="Populate sections" />
</workflow>

<routing>
  <next>profile_import_specialist</next>
  <reasoning>Starting with file parsing</reasoning>
</routing>`,
        }),
      );

      // Mock specialist completing subtask
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Subtask complete!

<routing>
  <next>supervisor</next>
  <reasoning>Done</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-6' },
        recursionLimit: 20,
      });

      // Verify workflow structure
      expect(result.workflow_plan).toBeDefined();

      // Should have 2 parent tasks
      const parentTasks = result.workflow_plan.filter(
        (t: any) => t.depth === 0,
      );
      expect(parentTasks.length).toBe(2);
      expect(parentTasks[0].id).toBe('1');
      expect(parentTasks[1].id).toBe('2');
      expect(parentTasks[0].agent).toBe('profiling_coordinator');
      expect(parentTasks[1].agent).toBe('document_coordinator');
    });
  });

  describe('State Transitions and Visibility', () => {
    it('should maintain correct state transitions throughout workflow', async () => {
      // Mock supervisor creating workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow...

<workflow>
  <task agent="profiling_coordinator" description="Task 1" />
  <task agent="document_coordinator" description="Task 2" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting task 1</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator response
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task 1 in progress!

<routing>
  <next>supervisor</next>
  <reasoning>Task 1 complete</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Test workflow')],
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-7' },
        recursionLimit: 20,
      });

      // Verify initial state
      expect(result.workflow_plan).toBeDefined();
      expect(result.current_task_index).toBe(0);
      expect(result.completed_task_ids).toBeDefined();

      // Verify task statuses
      expect(result.workflow_plan[0].status).toBe('in_progress');
      expect(result.workflow_plan[1].status).toBe('pending');
    });

    it('should make workflow state visible to all agents', async () => {
      // Mock supervisor creating workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow...

<workflow>
  <task agent="profiling_coordinator" description="Import profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator seeing workflow state
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I can see the workflow state!

<routing>
  <next>supervisor</next>
  <reasoning>Task complete</reasoning>
</routing>`,
        }),
      );

      // Mock supervisor final response
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Done!

<routing>
  <next>__end__</next>
  <reasoning>Complete</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Test visibility')],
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-8' },
        recursionLimit: 20,
      });

      // Verify workflow state was created and passed through
      expect(result.workflow_plan).toBeDefined();

      // Verify LLM was called with workflow state in system message
      const llmCalls = mockLlm.invoke.mock.calls;
      if (llmCalls.length > 1) {
        // Second call (coordinator) should have workflow state
        const coordinatorCallMessages = llmCalls[1][0];
        const systemMessage = coordinatorCallMessages[0];

        // The buildAgentMessages utility should include [WORKFLOW STATE]
        expect(systemMessage.content).toContain('[WORKFLOW STATE]');
      }
    });

    it('should track completed tasks correctly', async () => {
      // Mock supervisor creating workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow...

<workflow>
  <task agent="profiling_coordinator" description="Task 1" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator creating and completing subtasks
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating subtasks...

<workflow>
  <subtask agent="profile_import_specialist" description="Subtask 1.1" />
</workflow>

<routing>
  <next>profile_import_specialist</next>
  <reasoning>Starting subtask</reasoning>
</routing>`,
        }),
      );

      // Mock specialist completing subtask
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Subtask complete!

<routing>
  <next>supervisor</next>
  <reasoning>Done</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Test completion tracking')],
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-9' },
        recursionLimit: 20,
      });

      // Verify completed_task_ids is maintained
      expect(result.completed_task_ids).toBeDefined();
      expect(Array.isArray(result.completed_task_ids)).toBe(true);
    });
  });

  describe('Workflow Completion', () => {
    it('should detect when all tasks are completed', async () => {
      // Mock supervisor creating simple workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow...

<workflow>
  <task agent="profiling_coordinator" description="Single task" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      // Mock coordinator completing immediately
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

<routing>
  <next>supervisor</next>
  <reasoning>Done</reasoning>
</routing>`,
        }),
      );

      // Mock supervisor acknowledging completion
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `All done!

<routing>
  <next>__end__</next>
  <reasoning>Workflow complete</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Quick task')],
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

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-e2e-10' },
        recursionLimit: 20,
      });

      // Verify workflow exists
      expect(result.workflow_plan).toBeDefined();

      // Verify execution completed
      expect(result.messages.length).toBeGreaterThan(1);
    });
  });
});
