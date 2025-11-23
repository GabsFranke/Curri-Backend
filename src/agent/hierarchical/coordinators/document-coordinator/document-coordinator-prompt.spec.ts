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

    it('should explain how to create child todos', () => {
      expect(prompt).toContain('Creating Todos');
      expect(prompt).toContain('create child todos');
    });

    it('should provide examples of creating child todos', () => {
      expect(prompt).toContain('"id": "1.1"');
      expect(prompt).toContain('"id": "1.2"');
    });
  });

  describe('Requirement 5.2: Instructions on updating todo status', () => {
    it('should explain how to update todo status', () => {
      expect(prompt).toContain('"merge": true');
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
    it('should show hierarchical ID examples', () => {
      // The prompt should show examples like "1.1", "1.2"
      const hierarchicalIdPattern = /"id":\s*"1\.\d+"/;
      expect(prompt).toMatch(hierarchicalIdPattern);
    });

    it('should demonstrate parent-child relationship through examples', () => {
      // Parent todo would be "1", children are "1.1", "1.2"
      expect(prompt).toContain('"id": "1"');
      expect(prompt).toContain('"id": "1.1"');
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
      expect(prompt).toContain('Completing Work');
      expect(prompt).toContain('When all child todos done');
    });

    it('should explain evidence-based status updates', () => {
      expect(prompt).toContain('evidence');
      expect(prompt).toContain('Only mark todos "completed"');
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
