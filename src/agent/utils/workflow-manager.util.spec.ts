import { WorkflowManager } from './workflow-manager.util';
import { type AgentState, type WorkflowTask } from '../types/agent-state';

describe('WorkflowManager', () => {
  describe('getSpecialistView', () => {
    it('should return undefined when no workflow exists', () => {
      const state: Partial<AgentState> = {
        workflow_plan: undefined,
        current_task_index: 0,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when workflow is empty', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [],
        current_task_index: 0,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when current task index is out of bounds', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Parent task',
            status: 'completed',
          },
        ],
        current_task_index: 5,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when current task is not assigned to the specialist', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Parent task',
            status: 'in_progress',
          },
          {
            index: 1,
            id: '1.1',
            depth: 1,
            tier: 'specialist',
            agent: 'other_specialist',
            description: 'Subtask for other specialist',
            status: 'in_progress',
          },
        ],
        current_task_index: 1,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when current task is depth 0 (root task)', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_specialist',
            description: 'Root task',
            status: 'in_progress',
          },
        ],
        current_task_index: 0,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeUndefined();
    });

    it('should return parent task + current subtask for assigned specialist', () => {
      const parentTask: WorkflowTask = {
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'test_coordinator',
        description: 'Parent task',
        status: 'in_progress',
      };

      const currentSubtask: WorkflowTask = {
        index: 1,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Current subtask',
        status: 'in_progress',
      };

      const otherSubtask: WorkflowTask = {
        index: 2,
        id: '1.2',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Other subtask',
        status: 'pending',
      };

      const state: Partial<AgentState> = {
        workflow_plan: [parentTask, currentSubtask, otherSubtask],
        current_task_index: 1,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeDefined();
      expect(result).toHaveLength(2);
      expect(result![0]).toEqual(parentTask);
      expect(result![1]).toEqual(currentSubtask);
    });

    it('should exclude other subtasks even if assigned to same specialist', () => {
      const parentTask: WorkflowTask = {
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'test_coordinator',
        description: 'Parent task',
        status: 'in_progress',
      };

      const completedSubtask: WorkflowTask = {
        index: 1,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Completed subtask',
        status: 'completed',
      };

      const currentSubtask: WorkflowTask = {
        index: 2,
        id: '1.2',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Current subtask',
        status: 'in_progress',
      };

      const pendingSubtask: WorkflowTask = {
        index: 3,
        id: '1.3',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Pending subtask',
        status: 'pending',
      };

      const state: Partial<AgentState> = {
        workflow_plan: [
          parentTask,
          completedSubtask,
          currentSubtask,
          pendingSubtask,
        ],
        current_task_index: 2,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeDefined();
      expect(result).toHaveLength(2);
      expect(result![0]).toEqual(parentTask);
      expect(result![1]).toEqual(currentSubtask);
      // Should NOT include completedSubtask or pendingSubtask
    });

    it('should work with deeper nesting (depth 2)', () => {
      const parentTask: WorkflowTask = {
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'test_coordinator',
        description: 'Parent task',
        status: 'in_progress',
      };

      const subtask: WorkflowTask = {
        index: 1,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'other_specialist',
        description: 'Subtask',
        status: 'completed',
      };

      const currentAction: WorkflowTask = {
        index: 2,
        id: '1.1.1',
        depth: 2,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Current action',
        status: 'in_progress',
      };

      const state: Partial<AgentState> = {
        workflow_plan: [parentTask, subtask, currentAction],
        current_task_index: 2,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeDefined();
      expect(result).toHaveLength(2);
      expect(result![0]).toEqual(parentTask);
      expect(result![1]).toEqual(currentAction);
    });

    it('should return just current task if no parent task exists', () => {
      const currentSubtask: WorkflowTask = {
        index: 0,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Orphaned subtask',
        status: 'in_progress',
      };

      const state: Partial<AgentState> = {
        workflow_plan: [currentSubtask],
        current_task_index: 0,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeDefined();
      expect(result).toHaveLength(1);
      expect(result![0]).toEqual(currentSubtask);
    });

    it('should work with multiple root tasks and find correct parent', () => {
      const firstParent: WorkflowTask = {
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'coordinator_1',
        description: 'First parent',
        status: 'completed',
      };

      const firstSubtask: WorkflowTask = {
        index: 1,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'specialist_1',
        description: 'First subtask',
        status: 'completed',
      };

      const secondParent: WorkflowTask = {
        index: 2,
        id: '2',
        depth: 0,
        tier: 'coordinator',
        agent: 'coordinator_2',
        description: 'Second parent',
        status: 'in_progress',
      };

      const currentSubtask: WorkflowTask = {
        index: 3,
        id: '2.1',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Current subtask under second parent',
        status: 'in_progress',
      };

      const state: Partial<AgentState> = {
        workflow_plan: [firstParent, firstSubtask, secondParent, currentSubtask],
        current_task_index: 3,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeDefined();
      expect(result).toHaveLength(2);
      expect(result![0]).toEqual(secondParent);
      expect(result![1]).toEqual(currentSubtask);
    });

    it('should include optional context fields in filtered view', () => {
      const parentTask: WorkflowTask = {
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'test_coordinator',
        description: 'Parent task',
        status: 'in_progress',
      };

      const currentSubtask: WorkflowTask = {
        index: 1,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'test_specialist',
        description: 'Current subtask',
        status: 'in_progress',
        goal: 'Extract user profile data',
        context: 'User uploaded a PDF resume',
        constraints: 'Must preserve original formatting',
      };

      const state: Partial<AgentState> = {
        workflow_plan: [parentTask, currentSubtask],
        current_task_index: 1,
      };

      const result = WorkflowManager.getSpecialistView(
        state as AgentState,
        'test_specialist',
      );

      expect(result).toBeDefined();
      expect(result).toHaveLength(2);
      expect(result![1].goal).toBe('Extract user profile data');
      expect(result![1].context).toBe('User uploaded a PDF resume');
      expect(result![1].constraints).toBe('Must preserve original formatting');
    });
  });
});

  describe('formatForPrompt', () => {
    it('should return empty string when no workflow exists', () => {
      const state: Partial<AgentState> = {
        workflow_plan: undefined,
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toBe('');
    });

    it('should return empty string when workflow is empty', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toBe('');
    });

    it('should display cancelled status with ⊘ symbol', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Cancelled task',
            status: 'cancelled',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toContain('⊘');
      expect(result).toContain('Cancelled task');
    });

    it('should display goal field when present', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Task with goal',
            status: 'in_progress',
            goal: 'Extract user profile data',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toContain('Goal: Extract user profile data');
    });

    it('should display context field when present', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Task with context',
            status: 'in_progress',
            context: 'User uploaded a PDF resume',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toContain('Context: User uploaded a PDF resume');
    });

    it('should display constraints field when present', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Task with constraints',
            status: 'in_progress',
            constraints: 'Must preserve original formatting',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toContain('Constraints: Must preserve original formatting');
    });

    it('should display all optional fields when present', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Task with all fields',
            status: 'in_progress',
            goal: 'Extract user profile data',
            context: 'User uploaded a PDF resume',
            constraints: 'Must preserve original formatting',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toContain('Goal: Extract user profile data');
      expect(result).toContain('Context: User uploaded a PDF resume');
      expect(result).toContain('Constraints: Must preserve original formatting');
    });

    it('should properly indent optional fields for subtasks', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Parent task',
            status: 'in_progress',
          },
          {
            index: 1,
            id: '1.1',
            depth: 1,
            tier: 'specialist',
            agent: 'test_specialist',
            description: 'Subtask with fields',
            status: 'in_progress',
            goal: 'Parse resume',
            context: 'PDF format',
          },
        ],
        current_task_index: 1,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      // Subtask should have 2 spaces indent, optional fields should have 4 spaces
      expect(result).toContain('  ⋯ Subtask 1.1');
      expect(result).toContain('    Goal: Parse resume');
      expect(result).toContain('    Context: PDF format');
    });

    it('should not display optional fields when not present', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Task without optional fields',
            status: 'in_progress',
          },
        ],
        current_task_index: 0,
        completed_task_ids: [],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).not.toContain('Goal:');
      expect(result).not.toContain('Context:');
      expect(result).not.toContain('Constraints:');
    });

    it('should display all status symbols correctly', () => {
      const state: Partial<AgentState> = {
        workflow_plan: [
          {
            index: 0,
            id: '1',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Completed task',
            status: 'completed',
          },
          {
            index: 1,
            id: '2',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'In progress task',
            status: 'in_progress',
          },
          {
            index: 2,
            id: '3',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Failed task',
            status: 'failed',
          },
          {
            index: 3,
            id: '4',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Cancelled task',
            status: 'cancelled',
          },
          {
            index: 4,
            id: '5',
            depth: 0,
            tier: 'coordinator',
            agent: 'test_coordinator',
            description: 'Pending task',
            status: 'pending',
          },
        ],
        current_task_index: 1,
        completed_task_ids: ['1'],
      };

      const result = WorkflowManager.formatForPrompt(state as AgentState);

      expect(result).toContain('✓'); // completed
      expect(result).toContain('⋯'); // in_progress
      expect(result).toContain('✗'); // failed
      expect(result).toContain('⊘'); // cancelled
      expect(result).toContain('○'); // pending
    });
  });
