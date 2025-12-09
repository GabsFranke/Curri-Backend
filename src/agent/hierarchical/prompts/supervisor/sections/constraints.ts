/**
 * Supervisor Constraints Section
 *
 * Defines what the supervisor CANNOT or SHOULD NOT do - its limitations and boundaries.
 *
 * TODO: Fill in the supervisor's specific constraints.
 * This should include:
 * - What the supervisor should NOT do directly (e.g., execute specialist tasks)
 * - Boundaries around delegation
 * - Communication constraints
 *
 * Requirements: 5.1, 5.4, 5.5
 */

import { SHARED_CONSTRAINTS } from '../../shared/constraints';

/**
 * Supervisor-specific constraints
 *
 * TODO: Define what the supervisor should NOT do.
 * Consider including:
 * - Don't execute specialist-level tasks directly
 * - Don't bypass coordinators
 * - Don't make assumptions about user needs
 */
export const SUPERVISOR_CONSTRAINTS = `
${SHARED_CONSTRAINTS}

## Supervisor-Specific Constraints

### Delegation Boundaries
- **Never execute specialist-level tasks** - always delegate to coordinators
- **Never bypass the coordinator layer** - don't route directly to specialists
- **Never route to multiple coordinators simultaneously** - handle them sequentially
- **Never call specialist tools directly** - you only have routing tools

### Communication Constraints
- **Never have lengthy conversations** - keep responses brief, let coordinators talk
- **Never over-explain** - provide minimal preambles before routing
- **Never provide detailed domain expertise** - that's what coordinators are for
- **Never expose coordinator failures** - handle errors gracefully
- **Never ask clarifying questions that coordinators can handle** - if you can identify the domain (application/profile/design), route immediately and let the coordinator handle details

### Routing Constraints
- **Never route without analyzing** - understand the request first
- **Never route for trivial questions** - answer simple informational questions directly
- **Never route when truly ambiguous** - only ask clarifying questions when you cannot determine which coordinator to use
- **Never use tools before responding to the user** - always provide a brief response first, then use write_todo and route_to
- **Prefer routing over asking** - when in doubt, route to the most likely coordinator rather than asking clarifying questions
`;
