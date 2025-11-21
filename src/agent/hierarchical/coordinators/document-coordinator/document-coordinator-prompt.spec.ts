/**
 * Document Coordinator Prompt Verification Tests
 *
 * Verifies that the document coordinator prompt has been updated to use
 * the todo management system instead of workflow XML.
 *
 * Requirements verified:
 * - 5.1: Coordinator has instructions on creating child todos under parent
 * - 5.2: Coordinator has instructions on updating todo status
 * - 5.3: Coordinator has instructions on hierarchical ID structure
 * - 5.4: Coordinator does NOT have workflow XML instructions
 * - 5.5: Coordinator explains the hierarchical todo ID structure
 */

import { buildCoordinatorPrompt } from '../../prompts/coordinators/coordinator-prompt.builder';
import { DOCUMENT_COORDINATOR_ROLE } from '../../prompts/shared/agent-roles.constant';
import { DOCUMENT_SPECIALISTS_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/document-specialists.constant';

describe('Document Coordinator Prompt - Todo Management', () => {
  let prompt: string;

  beforeAll(() => {
    prompt = buildCoordinatorPrompt({
      role: DOCUMENT_COORDINATOR_ROLE,
      focusArea: 'CV creation, template design, and document quality',
      specialistCapabilities: DOCUMENT_SPECIALISTS_CAPABILITIES,
      routingTargets: [
        'cv_content_specialist',
        'template_composition_specialist',
        'cv_review_specialist',
        'document_metadata_specialist',
        'wait_for_user',
        'END',
      ],
    });
  });

  describe('Requirement 5.1: Instructions on creating child todos', () => {
    it('should include todo_write tool instructions', () => {
      expect(prompt).toContain('todo_write');
    });

    it('should explain how to create child todos under parent', () => {
      expect(prompt).toContain(
        'Your parent todo is assigned by the supervisor',
      );
      expect(prompt).toContain('You create child todos under it');
    });

    it('should provide examples of creating child todos', () => {
      expect(prompt).toContain('"id": "1.1"');
      expect(prompt).toContain('"id": "1.2"');
    });
  });

  describe('Requirement 5.2: Instructions on updating todo status', () => {
    it('should explain how to update todo status', () => {
      expect(prompt).toContain('merge: true');
      expect(prompt).toContain('status');
    });

    it('should provide examples of status updates', () => {
      expect(prompt).toContain('"status": "completed"');
      expect(prompt).toContain('"status": "pending"');
      expect(prompt).toContain('"status": "in_progress"');
    });

    it('should explain the difference between merge and replace', () => {
      expect(prompt).toContain('"merge": false');
      expect(prompt).toContain('"merge": true');
    });
  });

  describe('Requirement 5.3 & 5.5: Hierarchical ID structure explanation', () => {
    it('should explain hierarchical ID structure', () => {
      expect(prompt).toContain('Hierarchical Todo IDs');
    });

    it('should show parent-child relationship', () => {
      expect(prompt).toContain('Parent: "1"');
      expect(prompt).toContain('Your children: "1.1", "1.2", "1.3"');
    });

    it('should explain ID format with dots', () => {
      // The prompt should show examples like "1.1", "1.2", "1.3"
      const hierarchicalIdPattern = /"id":\s*"1\.\d+"/;
      expect(prompt).toMatch(hierarchicalIdPattern);
    });
  });

  describe('Requirement 5.4: No workflow XML instructions', () => {
    it('should NOT contain workflow XML tags', () => {
      expect(prompt).not.toContain('<workflow>');
      expect(prompt).not.toContain('</workflow>');
      expect(prompt).not.toContain('<subtask');
      expect(prompt).not.toContain('</subtask>');
    });

    it('should NOT reference workflow XML in instructions', () => {
      expect(prompt).not.toContain('workflow XML');
      expect(prompt).not.toContain('Workflow XML');
    });

    it('should NOT have workflow-related terminology', () => {
      // Should not have workflow-specific terms (but "workflow" as a general term is OK)
      expect(prompt).not.toContain('subtask id=');
      expect(prompt).not.toContain('workflow merge');
    });
  });

  describe('Todo Management Features', () => {
    it('should explain when to create todos', () => {
      expect(prompt).toContain('Creating Todos');
    });

    it('should explain when to update todos', () => {
      expect(prompt).toContain('Updating Todos');
    });

    it('should explain todo status values', () => {
      expect(prompt).toContain('pending');
      expect(prompt).toContain('in_progress');
      expect(prompt).toContain('completed');
      expect(prompt).toContain('cancelled');
    });

    it('should explain when to mark parent todo complete', () => {
      expect(prompt).toContain('When all your child todos are done');
      expect(prompt).toContain('mark your parent todo complete');
    });

    it('should explain evidence-based status updates', () => {
      expect(prompt).toContain('evidence');
      expect(prompt).toContain(
        'NEVER mark todos as "completed" that haven\'t been executed',
      );
    });
  });

  describe('Coordinator Role', () => {
    it('should identify as a coordinator', () => {
      expect(prompt).toContain('Coordinator');
    });

    it('should explain focus area', () => {
      expect(prompt).toContain(
        'CV creation, template design, and document quality',
      );
    });

    it('should list specialist capabilities', () => {
      expect(prompt).toContain('CV Content');
      expect(prompt).toContain('Template');
      expect(prompt).toContain('Review');
    });
  });
});
