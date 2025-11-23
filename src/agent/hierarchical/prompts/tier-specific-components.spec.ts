/**
 * Tier-Specific Components Tests
 *
 * Verifies that tier-specific shared components (coordinator and specialist)
 * are properly exported and contain expected content.
 */

import {
  COORDINATOR_WORKFLOW,
  COORDINATOR_CAPABILITIES,
} from './coordinators/shared';
import {
  SPECIALIST_WORKFLOW,
  SPECIALIST_CAPABILITIES,
} from './specialists/shared';

describe('Tier-Specific Components', () => {
  describe('Coordinator Shared Components', () => {
    describe('COORDINATOR_WORKFLOW', () => {
      it('should be defined', () => {
        expect(COORDINATOR_WORKFLOW).toBeDefined();
        expect(typeof COORDINATOR_WORKFLOW).toBe('string');
      });

      it('should contain workflow steps', () => {
        expect(COORDINATOR_WORKFLOW).toContain('Understand the request');
        expect(COORDINATOR_WORKFLOW).toContain('Create a plan');
        expect(COORDINATOR_WORKFLOW).toContain('Delegate to specialists');
        expect(COORDINATOR_WORKFLOW).toContain('Track progress');
        expect(COORDINATOR_WORKFLOW).toContain('Summarize results');
      });

      it('should contain todo management instructions', () => {
        expect(COORDINATOR_WORKFLOW).toContain('Todo Management');
        expect(COORDINATOR_WORKFLOW).toContain('todo_write');
        expect(COORDINATOR_WORKFLOW).toContain('Creating Todos');
        expect(COORDINATOR_WORKFLOW).toContain('Updating Todos');
        expect(COORDINATOR_WORKFLOW).toContain('Completing Work');
      });

      it('should contain status values', () => {
        expect(COORDINATOR_WORKFLOW).toContain('pending');
        expect(COORDINATOR_WORKFLOW).toContain('in_progress');
        expect(COORDINATOR_WORKFLOW).toContain('completed');
        expect(COORDINATOR_WORKFLOW).toContain('cancelled');
      });
    });

    describe('COORDINATOR_CAPABILITIES', () => {
      it('should be defined', () => {
        expect(COORDINATOR_CAPABILITIES).toBeDefined();
        expect(typeof COORDINATOR_CAPABILITIES).toBe('string');
      });

      it('should contain capability categories', () => {
        expect(COORDINATOR_CAPABILITIES).toContain('Planning & Orchestration');
        expect(COORDINATOR_CAPABILITIES).toContain('Todo Management');
        expect(COORDINATOR_CAPABILITIES).toContain('Communication');
        expect(COORDINATOR_CAPABILITIES).toContain('Routing & Delegation');
      });

      it('should describe coordinator abilities', () => {
        expect(COORDINATOR_CAPABILITIES).toContain(
          'Break down complex user requests',
        );
        expect(COORDINATOR_CAPABILITIES).toContain(
          'Create hierarchical todo structures',
        );
        expect(COORDINATOR_CAPABILITIES).toContain(
          'Delegate tasks to appropriate specialist agents',
        );
        expect(COORDINATOR_CAPABILITIES).toContain('Route to __end__');
      });
    });
  });

  describe('Specialist Shared Components', () => {
    describe('SPECIALIST_WORKFLOW', () => {
      it('should be defined', () => {
        expect(SPECIALIST_WORKFLOW).toBeDefined();
        expect(typeof SPECIALIST_WORKFLOW).toBe('string');
      });

      it('should contain workflow steps', () => {
        expect(SPECIALIST_WORKFLOW).toContain('Review your assigned todo');
        expect(SPECIALIST_WORKFLOW).toContain('Execute the task');
        expect(SPECIALIST_WORKFLOW).toContain('Provide a brief summary');
        expect(SPECIALIST_WORKFLOW).toContain('Mark todo completed');
        expect(SPECIALIST_WORKFLOW).toContain('Route to end');
      });

      it('should contain todo update instructions', () => {
        expect(SPECIALIST_WORKFLOW).toContain('Updating Todo Status');
        expect(SPECIALIST_WORKFLOW).toContain('todo_write');
        expect(SPECIALIST_WORKFLOW).toContain('route_to(__end__)');
      });

      it('should contain important notes', () => {
        expect(SPECIALIST_WORKFLOW).toContain('Important');
        expect(SPECIALIST_WORKFLOW).toContain(
          'Only mark your todo as completed when the work is actually done',
        );
      });
    });

    describe('SPECIALIST_CAPABILITIES', () => {
      it('should be defined', () => {
        expect(SPECIALIST_CAPABILITIES).toBeDefined();
        expect(typeof SPECIALIST_CAPABILITIES).toBe('string');
      });

      it('should contain capability categories', () => {
        expect(SPECIALIST_CAPABILITIES).toContain('Task Execution');
        expect(SPECIALIST_CAPABILITIES).toContain('Tool Usage');
        expect(SPECIALIST_CAPABILITIES).toContain('Communication');
        expect(SPECIALIST_CAPABILITIES).toContain('Todo Management');
      });

      it('should describe specialist abilities', () => {
        expect(SPECIALIST_CAPABILITIES).toContain(
          'Execute specific, focused tasks',
        );
        expect(SPECIALIST_CAPABILITIES).toContain(
          'Use your specialized tools',
        );
        expect(SPECIALIST_CAPABILITIES).toContain(
          'Update your assigned todo status',
        );
        expect(SPECIALIST_CAPABILITIES).toContain(
          'Handle edge cases and error conditions',
        );
      });
    });
  });

  describe('Component Composition', () => {
    it('should allow coordinator components to be composed together', () => {
      const composedPrompt = `
${COORDINATOR_CAPABILITIES}

${COORDINATOR_WORKFLOW}
      `.trim();

      expect(composedPrompt).toContain('Planning & Orchestration');
      expect(composedPrompt).toContain('Understand the request');
      expect(composedPrompt.length).toBeGreaterThan(0);
    });

    it('should allow specialist components to be composed together', () => {
      const composedPrompt = `
${SPECIALIST_CAPABILITIES}

${SPECIALIST_WORKFLOW}
      `.trim();

      expect(composedPrompt).toContain('Task Execution');
      expect(composedPrompt).toContain('Review your assigned todo');
      expect(composedPrompt.length).toBeGreaterThan(0);
    });
  });
});
