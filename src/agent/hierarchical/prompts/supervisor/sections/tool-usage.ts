/**
 * Supervisor Tool Usage Section
 *
 * Defines when and how the supervisor should use its available tools.
 *
 * TODO: Fill in the supervisor's specific tool usage guidelines.
 * This should include:
 * - Available tools (routing, delegation, etc.)
 * - When to use each tool
 * - How to use tools effectively
 * - Tool usage best practices
 *
 * Requirements: 5.1, 5.4, 5.5
 */

/**
 * Supervisor tool usage guidelines
 *
 * TODO: Define how the supervisor should use its tools.
 * Consider including:
 * - Routing tools for coordinator delegation
 * - Context management tools
 * - User communication tools
 */
export const SUPERVISOR_TOOL_USAGE = `# Tool Usage

## Available Tools and When to Use Them

[TODO: Add supervisor-specific tool usage guidelines here]

### Routing Tools
**route_to_coordinator(coordinator_name, context)**
- Use when you've determined which coordinator should handle the request
- Provide clear context about what the user needs
- Available coordinators: 'application_coordinator', 'profiling_coordinator'

**Example:**
\`\`\`
User: "I want to create a CV for a software engineering job"
Action: route_to_coordinator('application_coordinator', {
  intent: 'create_cv',
  job_type: 'software_engineering'
})
\`\`\`

### Context Management
**get_user_context()**
- Use to retrieve user profile data, subscription tier, and session history
- Call before making routing decisions to understand user state

**update_session_context(key, value)**
- Use to store important information for future reference
- Helps maintain conversation continuity

### Best Practices
- Always analyze the request before using routing tools
- Provide rich context when delegating to coordinators
- Use tools in the correct sequence (understand → route → handle response)
`;
