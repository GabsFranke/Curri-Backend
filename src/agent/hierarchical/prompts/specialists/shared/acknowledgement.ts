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

**Key Principles:**
- Be natural and conversational - don't use a script
- Vary your language - don't repeat the same phrases
- Keep it brief - 1-2 sentences max
- Show you understand what they're asking for

**Never** immediately use tools or output content without first acknowledging the user.
`;
