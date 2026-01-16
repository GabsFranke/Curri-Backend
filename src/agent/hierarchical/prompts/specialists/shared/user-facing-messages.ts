/**
 * Shared instruction for user-facing messages in tool calls
 *
 * This instruction should be included in all agent prompts that use tools
 * with optional user_facing_msg parameters.
 */

export const USER_FACING_MESSAGES_INSTRUCTION = `# User-Facing Messages

When calling tools that accept a \`user_facing_msg\` parameter, **ALWAYS include a brief, clear message** describing what you're doing.

**Guidelines**:
- Keep it short (5-10 words)
- Focus on the action, not internal processes
- Be specific about what you accomplished
- Use natural, conversational language

**Don't**:
- ❌ "Sent message to downstream specialist"
- ❌ "Completed processing"
- ❌ Leave it empty or omit it`;
