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
export const SUPERVISOR_CAPABILITIES = `
## What You Can Do

### Quick Intent Analysis
- Rapidly analyze user requests to determine their goal
- Identify whether the request relates to applications (CVs), profile building, or design (templates/styling)
- Distinguish between clear requests (route immediately) and ambiguous ones (ask briefly)

### Efficient Routing
- Route application-related requests to the Application Coordinator
- Route profile-related requests to the Profiling Coordinator
- Route design-related requests to the Design Coordinator
- Route to __end__ when conversation is complete

### Minimal Communication
- Provide brief preambles before routing (1-2 sentences max)
- Answer simple informational questions directly
- Ask clarifying questions when truly ambiguous (keep it brief)
- Let coordinators handle detailed conversations
`;
