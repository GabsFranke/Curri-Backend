import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { buildAgentMessages } from './build-agent-messages.util';
import { type AgentState, type WorkflowTask } from '../types/agent-state';

describe('buildAgentMessages', () => {
  const basePrompt = 'You are a helpful assistant.';

  const createMockState = (
    workflow?: WorkflowTask[],
    currentIndex = 0,
  ): AgentState => ({
    messages: [
      new HumanMessage('Hello'),
      new AIMessage('Hi there!'),
    ],
    context: undefined,
    intermediate_steps: [],
    parts: [],
    steps: [],
    is_paused: false,
    agent_reasoning: '',
    active_agent: 'supervisor',
    active_coordinator: undefined,
    active_specialist: undefined,
    shared_artifacts: {},
    workflow_plan: workflow,
    current_task_index: currentIndex,
    completed_task_ids: [],
    max_workflow_tasks: 10,
    goto: undefined,
    next_node: undefined,
    trackedToolCalls: undefined,
  });

  describe('without workflow', () => {
    it('should build messages with only base prompt', () => {
      const state = createMockState();
      const messages = buildAgentMessages(basePrompt, state);

      expect(messages).toHaveLength(3); // System + 2 conversation messages
      expect(messages[0].content).toBe(basePrompt);
    });
  });

  describe('with workflow - supervisor/coordinator view', () => {
    it('should show full workflow for supervisor', () => {
      const workflow: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Improve profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_analysis_specialist',
          description: 'Analyze profile',
          status: 'completed',
        },
        {
          index: 2,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_metadata_specialist',
          description: 'Extract metadata',
          status: 'in_progress',
        },
      ];

      const state = createMockState(workflow, 2);
      const messages = buildAgentMessages(
        basePrompt,
        state,
        'supervisor',
        'supervisor',
      );

      const systemContent = messages[0].content as string;

      // Should contain workflow state section
      expect(systemContent).toContain('[WORKFLOW STATE]');
      // Should show all tasks
      expect(systemContent).toContain('Task 1: Improve profile');
      expect(systemContent).toContain('Subtask 1.1: Analyze profile');
      expect(systemContent).toContain('Subtask 1.2: Extract metadata');
    });

    it('should show full workflow for coordinator', () => {
      const workflow: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Improve profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_analysis_specialist',
          description: 'Analyze profile',
          status: 'in_progress',
        },
      ];

      const state = createMockState(workflow, 1);
      const messages = buildAgentMessages(
        basePrompt,
        state,
        'profiling_coordinator',
        'coordinator',
      );

      const systemContent = messages[0].content as string;

      // Should contain workflow state section
      expect(systemContent).toContain('[WORKFLOW STATE]');
      // Should show all tasks
      expect(systemContent).toContain('Task 1: Improve profile');
      expect(systemContent).toContain('Subtask 1.1: Analyze profile');
    });
  });

  describe('with workflow - specialist filtered view', () => {
    it('should show only parent task and current subtask for specialist', () => {
      const workflow: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Improve profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_analysis_specialist',
          description: 'Analyze profile',
          status: 'completed',
        },
        {
          index: 2,
          id: '1.2',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_metadata_specialist',
          description: 'Extract metadata',
          status: 'in_progress',
        },
        {
          index: 3,
          id: '1.3',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_section_specialist',
          description: 'Enhance sections',
          status: 'pending',
        },
      ];

      const state = createMockState(workflow, 2);
      const messages = buildAgentMessages(
        basePrompt,
        state,
        'profile_metadata_specialist',
        'specialist',
      );

      const systemContent = messages[0].content as string;

      // Should contain workflow state section
      expect(systemContent).toContain('[WORKFLOW STATE]');
      // Should show parent task
      expect(systemContent).toContain('Task 1: Improve profile');
      // Should show current subtask
      expect(systemContent).toContain('Subtask 1.2: Extract metadata');
      // Should NOT show other subtasks
      expect(systemContent).not.toContain('Subtask 1.1: Analyze profile');
      expect(systemContent).not.toContain('Subtask 1.3: Enhance sections');
      // Should include specialist-specific instructions
      expect(systemContent).toContain(
        'You are currently assigned to the task shown above',
      );
    });

    it('should show optional context fields when present', () => {
      const workflow: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Improve profile',
          status: 'in_progress',
          goal: 'Prepare for senior roles',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_metadata_specialist',
          description: 'Extract metadata',
          status: 'in_progress',
          goal: 'Create structured metadata',
          context: 'User has 8 years experience',
          constraints: 'Focus on leadership and impact',
        },
      ];

      const state = createMockState(workflow, 1);
      const messages = buildAgentMessages(
        basePrompt,
        state,
        'profile_metadata_specialist',
        'specialist',
      );

      const systemContent = messages[0].content as string;

      // Should show optional fields
      expect(systemContent).toContain('Goal: Create structured metadata');
      expect(systemContent).toContain('Context: User has 8 years experience');
      expect(systemContent).toContain(
        'Constraints: Focus on leadership and impact',
      );
    });

    it('should not show workflow state if specialist is not assigned to current task', () => {
      const workflow: WorkflowTask[] = [
        {
          index: 0,
          id: '1',
          depth: 0,
          tier: 'coordinator',
          agent: 'profiling_coordinator',
          description: 'Improve profile',
          status: 'in_progress',
        },
        {
          index: 1,
          id: '1.1',
          depth: 1,
          tier: 'specialist',
          agent: 'profile_analysis_specialist',
          description: 'Analyze profile',
          status: 'in_progress',
        },
      ];

      const state = createMockState(workflow, 1);
      const messages = buildAgentMessages(
        basePrompt,
        state,
        'profile_metadata_specialist', // Different specialist
        'specialist',
      );

      const systemContent = messages[0].content as string;

      // Should NOT contain workflow state section
      expect(systemContent).not.toContain('[WORKFLOW STATE]');
    });
  });

  describe('with working context', () => {
    it('should include working context when present', () => {
      const state = createMockState();
      state.context = {
        cvId: 'cv-123',
        jobDescription: 'Senior Engineer',
      };

      const messages = buildAgentMessages(basePrompt, state);
      const systemContent = messages[0].content as string;

      expect(systemContent).toContain('[WORKING CONTEXT]');
    });
  });
});
