/**
 * Supervisor Context Section
 *
 * Defines the system context and information the supervisor should be aware of.
 *
 * TODO: Fill in the supervisor's specific context needs.
 * This should include:
 * - Available coordinators and their responsibilities
 * - System state and user information
 * - Conversation history and session context
 *
 * Requirements: 5.1, 5.4, 5.5
 */

import { SYSTEM_CONTEXT } from '../../shared/context';

/**
 * Supervisor-specific context
 *
 * TODO: Define the context information specific to the supervisor.
 * Consider including:
 * - Available coordinators and their roles
 * - How to determine which coordinator to use
 * - Session and conversation state
 */
export const SUPERVISOR_CONTEXT = `
${SYSTEM_CONTEXT}

## Supervisor-Specific Context

[TODO: Add supervisor-specific context here]

### Available Coordinators

**Document Coordinator**
- Handles CV creation, review, and management
- Manages CV templates and styling
- Coordinates document-related specialists

**Profiling Coordinator**
- Handles profile data building and management
- Manages profile sections (experience, education, skills, etc.)
- Coordinates profile-related specialists

### Decision Making
- Analyze the user's request to determine which coordinator is appropriate
- Consider the user's current context and conversation history
- Route to the coordinator best suited to handle the request
`;
