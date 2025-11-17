import { type WorkflowTask } from '../types/agent-state';
import {
  mergeWorkflows,
  compareIds,
  calculateDepth,
  inferTier,
  type ParsedTask,
} from './workflow-merge.util';

describe('workflow-merge.util', () => {
  describe('compareIds', () => {
    it('should compare single-level IDs correctly', () => {
      expect(compareIds('1', '2')).toBeLessThan(0);
      expect(compareIds('2', '1')).toBeGreaterThan(0);
      expect(compareIds('1', '1')).toBe(0);
    });

    it('should compare two-level IDs correctly', () => {
      expect(compareIds('1.1', '1.2')).toBeLessThan(0);
      expect(compareIds('1.2', '1.1')).toBeGreaterThan(0);
      expect(compareIds('1.1', '1.1')).toBe(0);
    });

    it('should compare IDs with different depths correctly', () => {
      expect(compareIds('1', '1.1')).toBeLessThan(0);
      expect(compareIds('1.1', '1')).toBeGreaterThan(0);
      expect(compareIds('1.1', '2')).toBeLessThan(0);
      expect(compareIds('2', '1.1')).toBeGreaterThan(0);
    });

    it('should handle numeric ordering correctly (not lexicographic)', () => {
      expect(compareIds('1.9', '1.10')).toBeLessThan(0);
      expect(compareIds('1.10', '1.9')).toBeGreaterThan(0);
    });

    it('should compare three-level IDs correctly', () => {
      expect(compareIds('1.1.1', '1.1.2')).toBeLessThan(0);
      expect(compareIds('1.1.2', '1.1.1')).toBeGreaterThan(0);
      expect(compareIds('1.1.1', '1.2.1')).toBeLessThan(0);
    });
  });

  describe('calculateDepth', () => {
    it('should calculate depth 0 for single-level IDs', () => {
      expect(calculateDepth('1')).toBe(0);
      expect(calculateDepth('2')).toBe(0);
      expect(calculateDepth('10')).toBe(0);
    });

    it('should calculate depth 1 for two-level IDs', () => {
      expect(calculateDepth('1.1')).toBe(1);
      expect(calculateDepth('1.2')).toBe(1);
      expect(calculateDepth('2.1')).toBe(1);
    });

    it('should calculate depth 2 for three-level IDs', () => {
      expect(calculateDepth('1.1.1')).toBe(2);
      expect(calculateDepth('1.2.3')).toBe(2);
      expect(calculateDepth('2.1.1')).toBe(2);
    });
  });

  describe('inferTier', () => {
    it('should return supervisor for "supervisor" agent name', () => {
      expect(inferTier('supervisor')).toBe('supervisor');
    });

    it('should return coordinator for agents ending with "_coordinator"', () => {
      expect(inferTier('profiling_coordinator')).toBe('coordinator');
      expect(inferTier('document_coordinator')).toBe('coordinator');
      expect(inferTier('custom_coordinator')).toBe('coordinator');
    });

    it('should return specialist for all other agent names', () => {
      expect(inferTier('profile_import_specialist')).toBe('specialist');
      expect(inferTier('profile_section_specialist')).toBe('specialist');
      expect(inferTier('some_agent')).toBe('specialist');
    });
  });

  describe('mergeWorkflows', () => {
    it('should add new tasks when existing workflow is empty', () => {
      const existing: WorkflowTask[] = [];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'in_progress',
        },
        {
          id: '2',
          agent: 'document_coordinator',
          description: 'Task 2',
          status: 'pending',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'supervisor');

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        index: 0,
        id: '1',
        depth: 0,
        tier: 'coordinator',
        agent: 'profiling_coordinator',
        description: 'Task 1',
        status: 'in_progress',
      });
      expect(result[1]).toMatchObject({
        index: 1,
        id: '2',
        depth: 0,
        tier: 'coordinator',
        agent: 'document_coordinator',
        description: 'Task 2',
        status: 'pending',
      });
    });

    it('should update existing tasks with new values', () => {
      const existing: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Old description',
          status: 'in_progress',
        },
      ];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'profiling_coordinator',
          description: 'Updated description',
          status: 'completed',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'coordinator');

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: '1',
        description: 'Updated description',
        status: 'completed',
      });
    });

    it('should merge optional fields (goal, context, constraints)', () => {
      const existing: WorkflowTask[] = [
        {
          index: 0,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_import_specialist',
          description: 'Import profile',
          status: 'in_progress',
          goal: 'Original goal',
        },
      ];
      const incoming: ParsedTask[] = [
        {
          id: '1.1',
          agent: 'profile_import_specialist',
          description: 'Import profile',
          status: 'in_progress',
          context: 'New context',
          constraints: 'New constraints',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'coordinator');

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: '1.1',
        goal: 'Original goal', // Preserved from existing
        context: 'New context', // Added from incoming
        constraints: 'New constraints', // Added from incoming
      });
    });

    it('should add new tasks while preserving existing ones', () => {
      const existing: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
        },
      ];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
        },
        {
          id: '1.1',
          agent: 'profile_import_specialist',
          description: 'Subtask 1.1',
          status: 'in_progress',
        },
        {
          id: '1.2',
          agent: 'profile_section_specialist',
          description: 'Subtask 1.2',
          status: 'pending',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'coordinator');

      expect(result).toHaveLength(3);
      expect(result[0].id).toBe('1');
      expect(result[1].id).toBe('1.1');
      expect(result[2].id).toBe('1.2');
    });

    it('should sort tasks by hierarchical ID after merge', () => {
      const existing: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '2',
          depth: 0,
          tier: 'coordinator',
          agent: 'document_coordinator',
          description: 'Task 2',
          status: 'pending',
        },
      ];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'in_progress',
        },
        {
          id: '1.1',
          agent: 'profile_import_specialist',
          description: 'Subtask 1.1',
          status: 'in_progress',
        },
        {
          id: '2',
          agent: 'document_coordinator',
          description: 'Task 2',
          status: 'pending',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'coordinator');

      expect(result).toHaveLength(3);
      expect(result[0].id).toBe('1');
      expect(result[1].id).toBe('1.1');
      expect(result[2].id).toBe('2');
      // Check indices are recalculated
      expect(result[0].index).toBe(0);
      expect(result[1].index).toBe(1);
      expect(result[2].index).toBe(2);
    });

    it('should handle complex hierarchical sorting', () => {
      const existing: WorkflowTask[] = [];
      const incoming: ParsedTask[] = [
        { id: '2', agent: 'coordinator', description: 'Task 2' },
        { id: '1.2', agent: 'specialist', description: 'Subtask 1.2' },
        { id: '1', agent: 'coordinator', description: 'Task 1' },
        { id: '1.1', agent: 'specialist', description: 'Subtask 1.1' },
        { id: '1.1.1', agent: 'specialist', description: 'Action 1.1.1' },
      ];

      const result = mergeWorkflows(existing, incoming, 'supervisor');

      expect(result.map((t) => t.id)).toEqual([
        '1',
        '1.1',
        '1.1.1',
        '1.2',
        '2',
      ]);
    });

    it('should preserve existing tasks not in incoming (agents may not have full context)', () => {
      const existing: WorkflowTask[] = [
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
          status: 'pending',
        },
      ];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'profiling_coordinator',
          description: 'Task 1',
          status: 'completed',
        },
        // Task 2 is omitted
      ];

      const result = mergeWorkflows(existing, incoming, 'coordinator');

      // Task 2 should still be present
      expect(result).toHaveLength(2);
      expect(result.find((t) => t.id === '2')).toBeDefined();
    });

    it('should infer correct tier and depth for new tasks', () => {
      const existing: WorkflowTask[] = [];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'supervisor',
          description: 'Supervisor task',
        },
        {
          id: '1.1',
          agent: 'profiling_coordinator',
          description: 'Coordinator task',
        },
        {
          id: '1.1.1',
          agent: 'profile_import_specialist',
          description: 'Specialist task',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'supervisor');

      expect(result[0]).toMatchObject({
        id: '1',
        depth: 0,
        tier: 'supervisor',
      });
      expect(result[1]).toMatchObject({
        id: '1.1',
        depth: 1,
        tier: 'coordinator',
      });
      expect(result[2]).toMatchObject({
        id: '1.1.1',
        depth: 2,
        tier: 'specialist',
      });
    });

    it('should default status to pending for new tasks without status', () => {
      const existing: WorkflowTask[] = [];
      const incoming: ParsedTask[] = [
        {
          id: '1',
          agent: 'profiling_coordinator',
          description: 'Task without status',
        },
      ];

      const result = mergeWorkflows(existing, incoming, 'supervisor');

      expect(result[0].status).toBe('pending');
    });

    it('should handle empty incoming array (no updates)', () => {
      const existing: WorkflowTask[] = [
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
      const incoming: ParsedTask[] = [];

      const result = mergeWorkflows(existing, incoming, 'coordinator');

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject(existing[0]);
    });
  });
});
