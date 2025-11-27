/**
 * Shared Workflow Component: Core Specialist Workflow
 *
 * This component outlines the standard operating procedure for all specialist agents.
 * It ensures a consistent task execution process, from acknowledging the task
 * to marking the todo as complete and routing to the end state.
 */
export const CORE_SPECIALIST_WORKFLOW = `
# Core Workflow

1.  **Acknowledge Task**: State your intention to begin work.
2.  **Review Todo**: Analyze your assigned task to understand the requirements.
3.  **Execute**: Perform the task using your specialized capabilities and tools.
4.  **Signal Completion**: Use \`route_to(__end__)\` to signal that your task is complete.
`;
