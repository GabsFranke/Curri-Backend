import { type WorkflowTask } from '../types/agent-state';
import {
  inferTier,
  insertSubtasks,
  reindexTasks,
} from './workflow-helpers.util';

describe('workflow-helpers.util', () => {
  describe('inferTier', () => {
    it('should return supervisor for "supervisor" agent name', () => {
      const result = inferTier('supervisor');
      expect(result).toBe('supervisor');
    });

    it('should return coordinator for agent names ending with "_coordinator"', () => {
      expect(inferTier('profiling_coordinator')).toBe('coordinator');
      expect(inferTier('document_coordinator')).toBe('coordinator');
      expect(inferTier('custom_coordinator')).toBe('coordinator');
    });

    it('should return specialist for agent names ending with "_specialist"', () => {
      expect(inferTier('profile_import_specialist')).toBe('specialist');
      expect(inferTier('cv_content_specialist')).toBe('specialist');
      expect(inferTier('template_design_specialist')).toBe('specialist');
    });

    it('should return specialist for agent names without known suffixes', () => {
      expect(inferTier('unknown_agent')).toBe('specialist');
      expect(inferTier('custom_agent')).toBe('specialist');
      expect(inferTier('agent')).toBe('specialist');
    });

    it('should handle edge cases', () => {
      expect(inferTier('')).toBe('specialist');
      expect(inferTier('_coordinator')).toBe('coordinator');
      expect(inferTier('coordinator')).toBe('specialist'); // Doesn't end with _coordinator
    });
  });

  describe('reindexTasks', () => {
    it('should update indices to match array positions', () => {
      const tasks: WorkflowTask[] = [
        {
          index: 5,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
        },
        {
          index: 10,
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Task 2',
          status: 'in_progress',
        },
        {
          index: 15,
          id: '3',
          depth: 0,
          tier: 'specialist',
          agent: 'cv_content_specialist',
          description: 'Task 3',
          status: 'pending',
        },
      ];

      const result = reindexTasks(tasks);

      expect(result[0].index).toBe(0);
      expect(result[1].index).toBe(1);
      expect(result[2].index).toBe(2);

      // Verify other fields remain unchanged
      expect(result[0].id).toBe('1');
      expect(result[1].id).toBe('2');
      expect(result[2].id).toBe('3');
    });

    it('should handle empty array', () => {
      const result = reindexTasks([]);
      expect(result).toEqual([]);
    });

    it('should handle single task', () => {
      const tasks: WorkflowTask[] = [
        {
          index: 99,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Single task',
          status: 'pending',
        },
      ];

      const result = reindexTasks(tasks);

      expect(result).toHaveLength(1);
      expect(result[0].index).toBe(0);
      expect(result[0].id).toBe('1');
    });

    it('should not mutate original array', () => {
      const tasks: WorkflowTask[] = [
        {
          index: 5,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'pending',
        },
      ];

      const result = reindexTasks(tasks);

      expect(tasks[0].index).toBe(5); // Original unchanged
      expect(result[0].index).toBe(0); // New array updated
    });
  });

  describe('insertSubtasks', () => {
    it('should insert subtasks after current task and re-index', () => {
      const plan: WorkflowTask[] = [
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
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Create CV',
          status: 'pending',
        },
      ];

      const subtasks: WorkflowTask[] = [
        {
          index: 0, // Will be updated
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Parse resume',
          status: 'in_progress',
        },
        {
          index: 0, // Will be updated
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_section_specialist',
          description: 'Populate sections',
          status: 'pending',
        },
      ];

      const result = insertSubtasks(plan, 0, subtasks);

      expect(result).toHaveLength(4);

      // Check task order
      expect(result[0].id).toBe('1');
      expect(result[1].id).toBe('1.1');
      expect(result[2].id).toBe('1.2');
      expect(result[3].id).toBe('2');

      // Check indices are sequential
      expect(result[0].index).toBe(0);
      expect(result[1].index).toBe(1);
      expect(result[2].index).toBe(2);
      expect(result[3].index).toBe(3);
    });

    it('should insert subtasks in the middle of a workflow', () => {
      const plan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
        },
        {
          index: 1,
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Task 2',
          status: 'in_progress',
        },
        {
          index: 2,
          id: '3',
          depth: 0,
          tier: 'coordinator',
          agent: 'template_coordinator',
          description: 'Task 3',
          status: 'pending',
        },
      ];

      const subtasks: WorkflowTask[] = [
        {
          index: 0,
          id: '2.1',
          depth: 1,
          tier: 'specialist',
          agent: 'cv_content_specialist',
          description: 'Subtask 2.1',
          status: 'in_progress',
        },
      ];

      const result = insertSubtasks(plan, 1, subtasks);

      expect(result).toHaveLength(4);
      expect(result[0].id).toBe('1');
      expect(result[1].id).toBe('2');
      expect(result[2].id).toBe('2.1');
      expect(result[3].id).toBe('3');

      // Check all indices are correct
      result.forEach((task, idx) => {
        expect(task.index).toBe(idx);
      });
    });

    it('should insert subtasks at the end of workflow', () => {
      const plan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
        },
        {
          index: 1,
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Task 2',
          status: 'in_progress',
        },
      ];

      const subtasks: WorkflowTask[] = [
        {
          index: 0,
          id: '2.1',
          depth: 1,
          tier: 'specialist',
          agent: 'cv_content_specialist',
          description: 'Subtask 2.1',
          status: 'in_progress',
        },
      ];

      const result = insertSubtasks(plan, 1, subtasks);

      expect(result).toHaveLength(3);
      expect(result[0].id).toBe('1');
      expect(result[1].id).toBe('2');
      expect(result[2].id).toBe('2.1');

      expect(result[0].index).toBe(0);
      expect(result[1].index).toBe(1);
      expect(result[2].index).toBe(2);
    });

    it('should handle inserting multiple subtasks', () => {
      const plan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'in_progress',
        },
      ];

      const subtasks: WorkflowTask[] = [
        {
          index: 0,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'specialist_1',
          description: 'Subtask 1',
          status: 'in_progress',
        },
        {
          index: 0,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'specialist_2',
          description: 'Subtask 2',
          status: 'pending',
        },
        {
          index: 0,
          id: '1.3',
          depth: 1,
          tier: 'specialist',
          agent: 'specialist_3',
          description: 'Subtask 3',
          status: 'pending',
        },
      ];

      const result = insertSubtasks(plan, 0, subtasks);

      expect(result).toHaveLength(4);
      expect(result.map((t) => t.id)).toEqual(['1', '1.1', '1.2', '1.3']);
      expect(result.map((t) => t.index)).toEqual([0, 1, 2, 3]);
    });

    it('should not mutate original arrays', () => {
      const plan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'in_progress',
        },
      ];

      const subtasks: WorkflowTask[] = [
        {
          index: 0,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'specialist_1',
          description: 'Subtask 1',
          status: 'in_progress',
        },
      ];

      const originalPlanLength = plan.length;
      const originalSubtasksLength = subtasks.length;

      const result = insertSubtasks(plan, 0, subtasks);

      expect(plan).toHaveLength(originalPlanLength);
      expect(subtasks).toHaveLength(originalSubtasksLength);
      expect(result).toHaveLength(2);
    });

    it('should handle empty subtasks array', () => {
      const plan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'in_progress',
        },
      ];

      const result = insertSubtasks(plan, 0, []);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('1');
      expect(result[0].index).toBe(0);
    });

    it('should preserve all task properties except index', () => {
      const plan: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
          result: { data: 'some result' },
        },
      ];

      const subtasks: WorkflowTask[] = [
        {
          index: 0,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'specialist_1',
          description: 'Subtask 1',
          status: 'in_progress',
          result: { data: 'subtask result' },
        },
      ];

      const result = insertSubtasks(plan, 0, subtasks);

      expect(result[0]).toEqual({
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'profiling_coordinator',
        description: 'Task 1',
        status: 'completed',
        result: { data: 'some result' },
      });

      expect(result[1]).toEqual({
        index: 1,
        id: '1.1',
        depth: 1,
        tier: 'specialist',
        agent: 'specialist_1',
        description: 'Subtask 1',
        status: 'in_progress',
        result: { data: 'subtask result' },
      });
    });
  });
});
