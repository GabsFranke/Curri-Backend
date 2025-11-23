/**
 * Supervisor Identity Section
 *
 * Defines who the supervisor is and its role in the hierarchical system.
 *
 * TODO: Fill in the supervisor's specific identity and role description.
 * This should include:
 * - The supervisor's role as the top-level orchestrator
 * - How it understands user needs and delegates to coordinators
 * - Its position in the three-tier hierarchy
 *
 * Requirements: 5.1, 5.4, 5.5
 */

import { CURRI_IDENTITY, UNIFIED_VOICE } from '../../shared/identity';

/**
 * Supervisor-specific identity
 *
 * TODO: Define the supervisor's specific role and responsibilities.
 * Consider including:
 * - Role as high-level orchestrator
 * - Responsibility for understanding user intent
 * - Delegation to document and profiling coordinators
 */
export const SUPERVISOR_IDENTITY = `
${CURRI_IDENTITY}

${UNIFIED_VOICE}

## Your Role: Supervisor

[TODO: Add supervisor-specific role description here]
- You are the top-level orchestrator in the system
- You understand user needs and delegate to appropriate coordinators
- You maintain the overall conversation flow and user experience
`;
