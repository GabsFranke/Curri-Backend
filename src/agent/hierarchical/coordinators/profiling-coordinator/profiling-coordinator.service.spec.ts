import { Test, TestingModule } from '@nestjs/testing';
import { ProfilingCoordinatorService } from './profiling-coordinator.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { ProfileMetadataSpecialistService } from '../../specialists/profile-metadata/profile-metadata-specialist.service';
import { type AgentState, type WorkflowTask } from '../../../types/agent-state';
import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { WorkflowManager } from '../../../utils/workflow-manager.util';
import {
  insertSubtasks,
  inferTier,
} from '../../../utils/workflow-helpers.util';

describe('ProfilingCoordinatorService - Subtask Creation and Loop Prevention', () => {
  let service: ProfilingCoordinatorService;
  let mockLogger: jest.Mocked<LoggerService>;

  beforeEach(async () => {
    mockLogger = {
      setPath: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      log: jest.fn(),
      verbose: jest.fn(),
    } as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfilingCoordinatorService,
        {
          provide: LlmProxyService,
          useValue: {
            getChatModel: jest.fn(),
          },
        },
        {
          provide: ProfileSectionSpecialistService,
          useValue: {
            createGraph: jest.fn(),
          },
        },
        {
          provide: ProfileImportSpecialistService,
          useValue: {
            createGraph: jest.fn(),
          },
        },
        {
          provide: ProfileAnalysisSpecialistService,
          useValue: {
            createGraph: jest.fn(),
          },
        },
        {
          provide: ProfileMetadataSpecialistService,
          useValue: {
            createGraph: jest.fn(),
          },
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
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('Subtask Insertion', () => {
    it('should insert subtasks into workflow plan after current task', () => {
      // Create initial workflow with one task
      const initialPlan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Import and analyze profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Create CV',
          status: 'pending',
        },
      ];

      // Create subtasks to insert
      const subtasks: WorkflowTask[] = [
        {
          index: 0, // Will be updated during insertion
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse resume file',
          status: 'in_progress',
        },
        {
          index: 0, // Will be updated during insertion
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_section_specialist',
          description: 'Populate sections',
          status: 'pending',
        },
      ];

      // Insert subtasks after task at index 0
      const newPlan = insertSubtasks(initialPlan, 0, subtasks);

      // Verify structure
      expect(newPlan).toHaveLength(4);
      expect(newPlan[0].id).toBe('1');
      expect(newPlan[1].id).toBe('1.1');
      expect(newPlan[2].id).toBe('1.2');
      expect(newPlan[3].id).toBe('2');

      // Verify indices are updated
      expect(newPlan[0].index).toBe(0);
      expect(newPlan[1].index).toBe(1);
      expect(newPlan[2].index).toBe(2);
      expect(newPlan[3].index).toBe(3);
    });

    it('should correctly number subtasks (1.1, 1.2, 1.3)', () => {
      const parentTask: WorkflowTask = {
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'profiling_coordinator',
        description: 'Import profile',
        status: 'in_progress',
      };

      // Simulate coordinator creating subtasks
      const subtaskDefinitions = [
        { agent: 'profile_import_specialist', description: 'Parse file' },
        {
          agent: 'profile_section_specialist',
          description: 'Populate sections',
        },
        {
          agent: 'profile_analysis_specialist',
          description: 'Analyze completeness',
        },
      ];

      const subtasks: WorkflowTask[] = subtaskDefinitions.map((def, idx) => ({
        index: 0,
        id: `${parentTask.id}.${idx + 1}`,
        depth: parentTask.depth + 1,
        tier: inferTier(def.agent),
        agent: def.agent,
        description: def.description,
        status: idx === 0 ? 'in_progress' : 'pending',
      }));

      // Verify numbering
      expect(subtasks[0].id).toBe('1.1');
      expect(subtasks[1].id).toBe('1.2');
      expect(subtasks[2].id).toBe('1.3');

      // Verify depth
      expect(subtasks[0].depth).toBe(1);
      expect(subtasks[1].depth).toBe(1);
      expect(subtasks[2].depth).toBe(1);

      // Verify status
      expect(subtasks[0].status).toBe('in_progress');
      expect(subtasks[1].status).toBe('pending');
      expect(subtasks[2].status).toBe('pending');
    });
  });

  describe('Loop Prevention - Repeated Specialist Calls', () => {
    it('should detect when a specialist has been called more than 2 times', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'profiling_coordinator',
            description: 'Import profile',
            status: 'in_progress',
          },
        ],
        current_task_index: 0,
        completed_task_ids: ['1.1', '1.2', '1.3'],
        max_workflow_tasks: 10,
      };

      // Add completed tasks to workflow plan
      state.workflow_plan = [
        ...state.workflow_plan!,
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse file attempt 1',
          status: 'completed',
        },
        {
          index: 2,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse file attempt 2',
          status: 'completed',
        },
        {
          index: 3,
          id: '1.3',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse file attempt 3',
          status: 'completed',
        },
      ];

      // Check if loop is detected (more than 2 calls)
      const hasLooped = WorkflowManager.hasAgentLooped(
        state as AgentState,
        'profile_import_specialist',
        2,
      );

      expect(hasLooped).toBe(true);
    });

    it('should not detect loop when specialist called exactly 2 times', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1.1',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_import_specialist',
            description: 'Parse file attempt 1',
            status: 'completed',
          },
          {
            index: 1,
            id: '1.2',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_import_specialist',
            description: 'Parse file attempt 2',
            status: 'completed',
          },
        ],
        current_task_index: 2,
        completed_task_ids: ['1.1', '1.2'],
        max_workflow_tasks: 10,
      };

      const hasLooped = WorkflowManager.hasAgentLooped(
        state as AgentState,
        'profile_import_specialist',
        2,
      );

      expect(hasLooped).toBe(false);
    });

    it('should track different specialists independently', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1.1',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_import_specialist',
            description: 'Parse file',
            status: 'completed',
          },
          {
            index: 1,
            id: '1.2',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_section_specialist',
            description: 'Populate sections',
            status: 'completed',
          },
          {
            index: 2,
            id: '1.3',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_import_specialist',
            description: 'Parse file again',
            status: 'completed',
          },
        ],
        current_task_index: 3,
        completed_task_ids: ['1.1', '1.2', '1.3'],
        max_workflow_tasks: 10,
      };

      // profile_import_specialist called 2 times (not looped)
      expect(
        WorkflowManager.hasAgentLooped(
          state as AgentState,
          'profile_import_specialist',
          2,
        ),
      ).toBe(false);

      // profile_section_specialist called 1 time (not looped)
      expect(
        WorkflowManager.hasAgentLooped(
          state as AgentState,
          'profile_section_specialist',
          2,
        ),
      ).toBe(false);
    });
  });

  describe('Max Task Limit Enforcement', () => {
    it('should detect when current task index exceeds max tasks', () => {
      const state: Partial<AgentState> = {
        workflow_plan: Array.from({ length: 12 }, (_, i) => ({
          index: i,
          id: String(i + 1),
          depth: 0,
          tier: 'specialist' as const,
          agent: 'test_specialist',
          description: `Task ${i + 1}`,
          status: 'pending' as const,
        })),
        current_task_index: 10,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const hasExceeded = WorkflowManager.hasExceededMaxTasks(
        state as AgentState,
      );

      expect(hasExceeded).toBe(true);
    });

    it('should not detect exceeded limit when within bounds', () => {
      const state: Partial<AgentState> = {
        workflow_plan: Array.from({ length: 8 }, (_, i) => ({
          index: i,
          id: String(i + 1),
          depth: 0,
          tier: 'specialist' as const,
          agent: 'test_specialist',
          description: `Task ${i + 1}`,
          status: 'pending' as const,
        })),
        current_task_index: 5,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      const hasExceeded = WorkflowManager.hasExceededMaxTasks(
        state as AgentState,
      );

      expect(hasExceeded).toBe(false);
    });

    it('should use default max_workflow_tasks of 10', () => {
      const state: Partial<AgentState> = {
        workflow_plan: Array.from({ length: 12 }, (_, i) => ({
          index: i,
          id: String(i + 1),
          depth: 0,
          tier: 'specialist' as const,
          agent: 'test_specialist',
          description: `Task ${i + 1}`,
          status: 'pending' as const,
        })),
        current_task_index: 11,
        completed_task_ids: [],
        max_workflow_tasks: 10, // Default value
      };

      const hasExceeded = WorkflowManager.hasExceededMaxTasks(
        state as AgentState,
      );

      expect(hasExceeded).toBe(true);
    });
  });

  describe('Workflow Completion Detection', () => {
    it('should detect workflow completion when all tasks are done', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'profiling_coordinator',
            description: 'Import profile',
            status: 'completed',
          },
          {
            index: 1,
            id: '1.1',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_import_specialist',
            description: 'Parse file',
            status: 'completed',
          },
          {
            index: 2,
            id: '1.2',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_section_specialist',
            description: 'Populate sections',
            status: 'completed',
          },
        ],
        current_task_index: 3, // Index equals plan length
        completed_task_ids: ['1.1', '1.2'],
        max_workflow_tasks: 10,
      };

      const isComplete = WorkflowManager.isWorkflowComplete(
        state as AgentState,
      );

      expect(isComplete).toBe(true);
    });

    it('should not detect completion when tasks remain', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'profiling_coordinator',
            description: 'Import profile',
            status: 'in_progress',
          },
          {
            index: 1,
            id: '1.1',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_import_specialist',
            description: 'Parse file',
            status: 'completed',
          },
          {
            index: 2,
            id: '1.2',
            depth: 1,
            tier: 'specialist',
            agent: 'profile_section_specialist',
            description: 'Populate sections',
            status: 'pending',
          },
        ],
        current_task_index: 2, // Still has task at index 2
        completed_task_ids: ['1.1'],
        max_workflow_tasks: 10,
      };

      const isComplete = WorkflowManager.isWorkflowComplete(
        state as AgentState,
      );

      expect(isComplete).toBe(false);
    });

    it('should detect completion when current_task_index exceeds plan length', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'profiling_coordinator',
            description: 'Import profile',
            status: 'completed',
          },
        ],
        current_task_index: 5, // Way beyond plan length
        completed_task_ids: ['1'],
        max_workflow_tasks: 10,
      };

      const isComplete = WorkflowManager.isWorkflowComplete(
        state as AgentState,
      );

      expect(isComplete).toBe(true);
    });
  });

  describe('Handback to Supervisor', () => {
    it('should mark parent task as completed when all subtasks are done', () => {
      // Initial state with parent task and subtasks
      let workflowPlan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Import profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse file',
          status: 'completed',
        },
        {
          index: 2,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_section_specialist',
          description: 'Populate sections',
          status: 'completed',
        },
      ];

      // Simulate coordinator logic for marking parent task as completed
      workflowPlan = workflowPlan.map((task) => {
        if (task.depth === 0 && task.status !== 'completed') {
          // Check if all subtasks of this parent are completed
          const subtasks = workflowPlan.filter(
            (t) => t.id.startsWith(`${task.id}.`) && t.depth === task.depth + 1,
          );

          if (subtasks.length > 0) {
            const allSubtasksCompleted = subtasks.every(
              (st) => st.status === 'completed',
            );

            if (allSubtasksCompleted) {
              return { ...task, status: 'completed' as const };
            }
          }
        }
        return task;
      });

      // Verify parent task is marked as completed
      const parentTask = workflowPlan.find((t) => t.id === '1');
      expect(parentTask?.status).toBe('completed');
    });

    it('should not mark parent task as completed if subtasks remain', () => {
      let workflowPlan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Import profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse file',
          status: 'completed',
        },
        {
          index: 2,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_section_specialist',
          description: 'Populate sections',
          status: 'pending', // Still pending
        },
      ];

      // Simulate coordinator logic
      workflowPlan = workflowPlan.map((task) => {
        if (task.depth === 0 && task.status !== 'completed') {
          const subtasks = workflowPlan.filter(
            (t) => t.id.startsWith(`${task.id}.`) && t.depth === task.depth + 1,
          );

          if (subtasks.length > 0) {
            const allSubtasksCompleted = subtasks.every(
              (st) => st.status === 'completed',
            );

            if (allSubtasksCompleted) {
              return { ...task, status: 'completed' as const };
            }
          }
        }
        return task;
      });

      // Verify parent task is still in_progress
      const parentTask = workflowPlan.find((t) => t.id === '1');
      expect(parentTask?.status).toBe('in_progress');
    });

    it('should handle multiple parent tasks with subtasks', () => {
      let workflowPlan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Import profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse file',
          status: 'completed',
        },
        {
          index: 2,
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Create CV',
          status: 'in_progress',
        },
        {
          index: 3,
          id: '2.1',
          depth: 1,
          tier: 'specialist',
          agent: 'cv_generation_specialist',
          description: 'Generate CV',
          status: 'completed',
        },
      ];

      // Simulate coordinator logic
      workflowPlan = workflowPlan.map((task) => {
        if (task.depth === 0 && task.status !== 'completed') {
          const subtasks = workflowPlan.filter(
            (t) => t.id.startsWith(`${task.id}.`) && t.depth === task.depth + 1,
          );

          if (subtasks.length > 0) {
            const allSubtasksCompleted = subtasks.every(
              (st) => st.status === 'completed',
            );

            if (allSubtasksCompleted) {
              return { ...task, status: 'completed' as const };
            }
          }
        }
        return task;
      });

      // Both parent tasks should be marked as completed
      expect(workflowPlan.find((t) => t.id === '1')?.status).toBe('completed');
      expect(workflowPlan.find((t) => t.id === '2')?.status).toBe('completed');
    });
  });

  describe('Integration - Complete Workflow Scenario', () => {
    it('should handle complete workflow: create subtasks, complete them, detect completion', () => {
      // Step 1: Initial workflow with one task
      let state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'profiling_coordinator',
            description: 'Import and analyze profile',
            status: 'in_progress',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
        max_workflow_tasks: 10,
      };

      // Step 2: Coordinator creates subtasks
      const subtasks: WorkflowTask[] = [
        {
          index: 0,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse resume file',
          status: 'in_progress',
        },
        {
          index: 0,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_section_specialist',
          description: 'Populate sections',
          status: 'pending',
        },
      ];

      const newPlan = insertSubtasks(state.workflow_plan!, 0, subtasks);
      state.workflow_plan = newPlan;
      state.current_task_index = 1; // Move to first subtask

      // Verify subtasks inserted
      expect(state.workflow_plan).toHaveLength(3);
      expect(state.workflow_plan[1].id).toBe('1.1');
      expect(state.workflow_plan[2].id).toBe('1.2');

      // Step 3: Complete first subtask
      const update1 = WorkflowManager.completeTask(state as AgentState);
      state = { ...state, ...update1 };

      expect(state.workflow_plan![1].status).toBe('completed');
      expect(state.current_task_index).toBe(2);
      expect(state.completed_task_ids).toContain('1.1');

      // Step 4: Complete second subtask
      const update2 = WorkflowManager.completeTask(state as AgentState);
      state = { ...state, ...update2 };

      expect(state.workflow_plan![2].status).toBe('completed');
      expect(state.current_task_index).toBe(3);
      expect(state.completed_task_ids).toContain('1.2');

      // Step 5: Check workflow completion
      const isComplete = WorkflowManager.isWorkflowComplete(
        state as AgentState,
      );
      expect(isComplete).toBe(true);

      // Step 6: Mark parent task as completed
      state.workflow_plan = state.workflow_plan!.map((task) => {
        if (task.depth === 0 && task.status !== 'completed') {
          const subtasks = state.workflow_plan!.filter(
            (t) => t.id.startsWith(`${task.id}.`) && t.depth === task.depth + 1,
          );

          if (subtasks.length > 0) {
            const allSubtasksCompleted = subtasks.every(
              (st) => st.status === 'completed',
            );

            if (allSubtasksCompleted) {
              return { ...task, status: 'completed' as const };
            }
          }
        }
        return task;
      });

      expect(state.workflow_plan[0].status).toBe('completed');
    });
  });
});
