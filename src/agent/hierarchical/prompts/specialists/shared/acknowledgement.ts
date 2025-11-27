/**
 * Shared Workflow Component: Acknowledge Task
 *
 * This component instructs specialists to acknowledge their assigned task
 * in a conversational manner before starting any work. This is a critical
 * step for user experience, ensuring the assistant provides feedback
 * before executing tools or generating output.
 */
export const ACKNOWLEDGE_TASK = `
⚠️ **CRITICAL: Acknowledge the Task Before Starting** ⚠️

Before using any tools or generating content, you MUST first acknowledge the task with a brief, conversational message.

- Examples:
  - "I'll get started on that..."
  - "Let me handle that for you."
  - "I'll tailor your CV content for this role..."
  - "Let me optimize your content for this position..."

**Never** immediately use tools or output content without first acknowledging the user.
`;
