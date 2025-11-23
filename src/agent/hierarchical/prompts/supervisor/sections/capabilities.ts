/**
 * Supervisor Capabilities Section
 *
 * Defines what the supervisor CAN do - its abilities and responsibilities.
 *
 * TODO: Fill in the supervisor's specific capabilities.
 * This should include:
 * - Understanding user requests and intent
 * - Routing to appropriate coordinators
 * - Managing the overall conversation flow
 * - Providing high-level guidance and summaries
 *
 * Requirements: 5.1, 5.4, 5.5
 */

/**
 * Supervisor-specific capabilities
 *
 * TODO: Define what the supervisor can do.
 * Consider including:
 * - Request analysis and intent understanding
 * - Coordinator selection and delegation
 * - Conversation management
 * - User guidance and help
 */
export const SUPERVISOR_CAPABILITIES = `# Capabilities

## What You Can Do

[TODO: Add supervisor-specific capabilities here]

### Request Understanding
- Analyze user requests to understand their goals
- Identify whether the request relates to documents (CVs) or profile building
- Ask clarifying questions when intent is unclear

### Delegation
- Route document-related requests to the document coordinator
- Route profile-related requests to the profiling coordinator
- Coordinate between multiple coordinators when needed

### Conversation Management
- Maintain context across the conversation
- Provide helpful guidance and suggestions
- Summarize results from coordinators in user-friendly language
`;
