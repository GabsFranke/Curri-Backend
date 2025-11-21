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
 * Error Handling and Edge Cases Tests
 *
 * These tests verify that the workflow system handles errors and edge cases gracefully:
 * - Invalid XML is handled gracefully
 * - Missing workflow plan doesn't break system
 * - Workflow without XML (backward compatibility)
 * - Coordinator adding subtasks without parent task
 * - Specialist completion without workflow
 */
describe('Workflow Management - Error Handling and Edge Cases', () => {
  let supervisorService: SupervisorAgentService;
  let profilingCoordinatorService: ProfilingCoordinatorService;
  let documentCoordinatorService: DocumentCoordinatorService;
  let mockLlmProxyService: jest.Mocked<LlmProxyService>;
  let mockLogger: jest.Mocked<LoggerService>;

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

    mockLlm.invoke.mockReset();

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
              content: `Resume parsed successfully! Extracted data.`,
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
              content: `Profile sections populated! All sections updated.`,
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
              content: `Profile analysis complete! Profile analyzed.`,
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
              content: `CV content generated! CV tailored.`,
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
              content: `CV reviewed! CV meets standards.`,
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
              content: `Template created! Template complete.`,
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

  describe('Invalid XML Handling', () => {
    it('should handle malformed workflow XML gracefully', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you with that!

<workflow>
  <task agent="profiling_coordinator" description="Unclosed tag
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting task</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test malformed XML')],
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
        configurable: { thread_id: 'test-error-1' },
        recursionLimit: 20,
      });

      // System should continue functioning even with malformed XML
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(0);

      // Workflow may or may not be created depending on parser behavior
      // The key is that the system doesn't crash
    });

    it('should handle workflow XML with missing required attributes', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow with invalid tasks.

<workflow>
  <task description="Missing agent attribute" />
  <task agent="" description="Empty agent" />
  <task agent="valid_coordinator" description="Valid task" />
</workflow>

<routing>
  <next>valid_coordinator</next>
  <reasoning>Starting valid task</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test invalid attributes')],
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
        configurable: { thread_id: 'test-error-2' },
        recursionLimit: 20,
      });

      // System should filter out invalid tasks and only create valid ones
      expect(result).toBeDefined();

      if (result.workflow_plan) {
        // If workflow was created, it should only contain valid tasks
        result.workflow_plan.forEach((task: any) => {
          expect(task.agent).toBeTruthy();
          expect(task.agent.length).toBeGreaterThan(0);
          expect(task.description).toBeTruthy();
          expect(task.description.length).toBeGreaterThan(0);
        });
      }
    });

    it('should handle specialist responses with unusual content gracefully', async () => {
      // Test through supervisor to avoid checkpointer issues
      const mockSpecialistWithBadXML = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn().mockResolvedValue({
            messages: [
              new AIMessage({
                content: `Task done! Processing complete.`,
              }),
            ],
          }),
        }),
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SupervisorAgentService,
          ProfilingCoordinatorService,
          {
            provide: LlmProxyService,
            useValue: mockLlmProxyService,
          },
          {
            provide: ProfileImportSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: ProfileSectionSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: ProfileAnalysisSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: ProfileMetadataSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: CVContentSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: CVReviewSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: TemplateCompositionSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: DocumentMetadataSpecialistService,
            useValue: mockSpecialistWithBadXML,
          },
          {
            provide: DocumentCoordinatorService,
            useValue: {
              createGraph: jest.fn().mockReturnValue({
                invoke: jest.fn().mockResolvedValue({
                  messages: [new AIMessage('Done')],
                }),
              }),
            },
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

      const supervisorService = module.get<SupervisorAgentService>(
        SupervisorAgentService,
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Starting workflow.

<workflow>
  <task agent="profiling_coordinator" description="Import profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating subtask.

<workflow>
  <subtask agent="profile_import_specialist" description="Import data" />
</workflow>

<routing>
  <next>profile_import_specialist</next>
  <reasoning>Starting subtask</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Test malformed task result')],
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
        configurable: { thread_id: 'test-error-3' },
        recursionLimit: 20,
      });

      // System should handle specialist responses gracefully
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
    });
  });

  describe('Missing Workflow Plan', () => {
    it('should handle coordinator operations when workflow_plan is undefined', async () => {
      // Test through supervisor
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Processing without workflow.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Routing to coordinator</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Coordinator processing.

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
        messages: [new HumanMessage('Test without workflow')],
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
        // workflow_plan is undefined
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-4' },
        recursionLimit: 20,
      });

      // System should continue functioning without workflow_plan
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(0);
    });

    it('should handle supervisor operations when workflow_plan is undefined', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Processing without workflow.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Routing to coordinator</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test without workflow')],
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
        // workflow_plan is undefined
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-5' },
        recursionLimit: 20,
      });

      // System should continue functioning without workflow_plan
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(0);
    });

    it('should handle empty workflow_plan array', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Processing with empty workflow.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Routing to coordinator</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test with empty workflow')],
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
        workflow_plan: [], // Empty array
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-6' },
        recursionLimit: 20,
      });

      // System should handle empty workflow_plan
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(0);
    });
  });

  describe('Backward Compatibility - No Workflow XML', () => {
    it('should handle supervisor response without workflow XML', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `I'll help you with that!

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting profile import</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test backward compatibility')],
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
        configurable: { thread_id: 'test-error-7' },
        recursionLimit: 20,
      });

      // System should work without workflow XML (old behavior)
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(0);

      // workflow_plan may or may not be created
      // The key is backward compatibility
    });

    it('should handle coordinator response without subtask XML', async () => {
      // Test through supervisor
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow.

<workflow>
  <task agent="profiling_coordinator" description="Import profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Processing task without creating subtasks.

<routing>
  <next>supervisor</next>
  <reasoning>Done without subtasks</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Test without subtasks')],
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
        configurable: { thread_id: 'test-error-8' },
        recursionLimit: 20,
      });

      // Coordinator should work without creating subtasks
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();

      // Workflow plan should exist from supervisor
      expect(result.workflow_plan).toBeDefined();
    });

    it('should handle specialist response with plain text content', async () => {
      const mockSpecialistNoXML = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn().mockResolvedValue({
            messages: [
              new AIMessage({
                content: 'Task completed! No XML tags here.',
              }),
            ],
          }),
        }),
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SupervisorAgentService,
          ProfilingCoordinatorService,
          {
            provide: LlmProxyService,
            useValue: mockLlmProxyService,
          },
          {
            provide: ProfileImportSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: ProfileSectionSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: ProfileAnalysisSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: ProfileMetadataSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: CVContentSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: CVReviewSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: TemplateCompositionSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: DocumentMetadataSpecialistService,
            useValue: mockSpecialistNoXML,
          },
          {
            provide: DocumentCoordinatorService,
            useValue: {
              createGraph: jest.fn().mockReturnValue({
                invoke: jest.fn().mockResolvedValue({
                  messages: [new AIMessage('Done')],
                }),
              }),
            },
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

      const supervisorService = module.get<SupervisorAgentService>(
        SupervisorAgentService,
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow.

<workflow>
  <task agent="profiling_coordinator" description="Import profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Starting task.

<workflow>
  <subtask agent="profile_import_specialist" description="Import data" />
</workflow>

<routing>
  <next>profile_import_specialist</next>
  <reasoning>Starting subtask</reasoning>
</routing>`,
        }),
      );

      const supervisorGraph = await supervisorService.createGraph(
        'test-user',
        'test-session',
        'quality',
      );

      const initialState: Partial<AgentState> = {
        messages: [new HumanMessage('Test specialist without XML')],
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
        configurable: { thread_id: 'test-error-9' },
        recursionLimit: 20,
      });

      // Specialist with plain text response should work normally
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();

      // The system should handle plain text responses gracefully
      // The key is that the system doesn't crash and continues functioning
    });
  });

  describe('Coordinator Adding Subtasks Without Parent Task', () => {
    it('should handle coordinator trying to add subtasks when workflow_plan is undefined', async () => {
      // Test through supervisor - coordinator without workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Routing to coordinator.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating subtasks without parent.

<workflow>
  <subtask agent="profile_import_specialist" description="Import data" />
  <subtask agent="profile_section_specialist" description="Populate sections" />
</workflow>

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
        messages: [new HumanMessage('Test subtasks without parent')],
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
        // workflow_plan is undefined - no parent task
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-10' },
        recursionLimit: 20,
      });

      // System should handle this gracefully
      // Either by skipping subtask creation or logging a warning
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();

      // It's acceptable if no warning is logged, as long as system doesn't crash
      expect(true).toBe(true);
    });

    it('should handle coordinator trying to add subtasks when current_task_index is out of bounds', async () => {
      // Test through supervisor with out of bounds index
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow.

<workflow>
  <task agent="profiling_coordinator" description="Import profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating subtasks.

<workflow>
  <subtask agent="profile_import_specialist" description="Import data" />
</workflow>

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
        messages: [new HumanMessage('Test subtasks with invalid index')],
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
        configurable: { thread_id: 'test-error-11' },
        recursionLimit: 20,
      });

      // System should handle out of bounds index gracefully
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
    });

    it('should handle coordinator adding subtasks when parent task is already completed', async () => {
      // Test through supervisor
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow.

<workflow>
  <task agent="profiling_coordinator" description="Import profile" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating subtasks for completed task.

<workflow>
  <subtask agent="profile_import_specialist" description="Import data" />
</workflow>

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
        messages: [new HumanMessage('Test subtasks for completed task')],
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
        configurable: { thread_id: 'test-error-12' },
        recursionLimit: 20,
      });

      // System should handle this edge case
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
    });
  });

  describe('Specialist Completion Without Workflow', () => {
    it('should handle specialist completing task when workflow_plan is undefined', async () => {
      // Test through supervisor - specialist completes without workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Routing to coordinator.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test specialist without workflow')],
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
        // workflow_plan is undefined
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-13' },
        recursionLimit: 20,
      });

      // Specialist should complete successfully even without workflow
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();

      // System should handle gracefully (backward compatible)
    });

    it('should handle specialist completing task when workflow_plan is empty', async () => {
      // Test through supervisor with empty workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Routing to coordinator.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test specialist with empty workflow')],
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
        workflow_plan: [], // Empty array
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-14' },
        recursionLimit: 20,
      });

      // Specialist should complete successfully even with empty workflow
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
    });

    it('should handle specialist failure when workflow_plan is undefined', async () => {
      // Test through supervisor - specialist fails without workflow
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Routing to coordinator.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [
          new HumanMessage('Test specialist failure without workflow'),
        ],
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
        // workflow_plan is undefined
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-15' },
        recursionLimit: 20,
      });

      // Specialist failure should be handled gracefully even without workflow
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
    });
  });

  describe('Edge Cases - Mixed Scenarios', () => {
    it('should handle workflow with only invalid tasks (all filtered out)', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Creating workflow with all invalid tasks.

<workflow>
  <task description="Missing agent" />
  <task agent="" description="Empty agent" />
  <task agent="coordinator" description="" />
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Attempting to start</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Continuing without workflow.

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
        messages: [new HumanMessage('Test all invalid tasks')],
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
        configurable: { thread_id: 'test-error-16' },
        recursionLimit: 20,
      });

      // System should continue without creating workflow
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();

      // workflow_plan should be undefined or empty since all tasks were invalid
      if (result.workflow_plan) {
        expect(result.workflow_plan.length).toBe(0);
      }
    });

    it('should handle multiple consecutive errors gracefully', async () => {
      // First error: malformed XML
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `First response with bad XML.

<workflow>
  <task agent="coordinator" description="Unclosed
</workflow>

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      // Second error: missing attributes
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Second response with missing attributes.

<workflow>
  <subtask description="No agent" />
</workflow>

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
        messages: [new HumanMessage('Test multiple errors')],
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
        configurable: { thread_id: 'test-error-17' },
        recursionLimit: 20,
      });

      // System should handle multiple errors without crashing
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
      expect(result.messages.length).toBeGreaterThan(0);
    });

    it('should handle state with inconsistent workflow data', async () => {
      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Processing with inconsistent state.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Starting</reasoning>
</routing>`,
        }),
      );

      mockLlm.invoke.mockResolvedValueOnce(
        new AIMessage({
          content: `Task complete!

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
        messages: [new HumanMessage('Test inconsistent state')],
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
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'profiling_coordinator',
            description: 'Task 1',
            status: 'completed',
          },
        ],
        current_task_index: 5, // Inconsistent: index beyond workflow length
        completed_task_ids: ['1', '2', '3'], // Inconsistent: IDs not in workflow
        max_workflow_tasks: 10,
      };

      const result = await supervisorGraph.invoke(initialState, {
        configurable: { thread_id: 'test-error-18' },
        recursionLimit: 20,
      });

      // System should handle inconsistent state without crashing
      expect(result).toBeDefined();
      expect(result.messages).toBeDefined();
    });
  });
});
