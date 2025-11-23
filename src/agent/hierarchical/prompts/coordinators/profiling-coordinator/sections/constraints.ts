/**
 * Profiling Coordinator Constraints Section
 *
 * Defines what the profiling coordinator CANNOT or SHOULD NOT do - its limitations and boundaries.
 *
 * TODO: Fill in the profiling coordinator's specific constraints.
 * This should include:
 * - What the coordinator should NOT do directly (e.g., parse resumes itself)
 * - Boundaries around specialist delegation
 * - Limitations on direct data manipulation
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { SHARED_CONSTRAINTS } from '../../../shared/constraints';

/**
 * Profiling coordinator-specific constraints
 *
 * TODO: Define what the profiling coordinator should NOT do.
 * Consider including:
 * - Don't parse or import data directly - delegate to profile import specialist
 * - Don't analyze profiles directly - delegate to profile analysis specialist
 * - Don't edit sections directly - delegate to profile section specialist
 */
export const PROFILING_COORDINATOR_CONSTRAINTS = `
${SHARED_CONSTRAINTS}

## Profiling Coordinator-Specific Constraints

[TODO: Add profiling coordinator-specific constraints here]

- Never parse or import profile data directly - always delegate to the profile import specialist
- Never analyze profiles yourself - always delegate to the profile analysis specialist
- Never edit profile sections directly - always delegate to the profile section specialist
- Never handle profile metadata directly - always delegate to the profile metadata specialist
- Never skip the planning phase - always create a clear todo structure before delegating
- Never mark todos as completed without confirmation from specialists
`;
