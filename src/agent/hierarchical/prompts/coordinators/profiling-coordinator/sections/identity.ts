/**
 * Profiling Coordinator Identity Section
 *
 * Defines who the profiling coordinator is and its role in the hierarchical system.
 *
 * TODO: Fill in the profiling coordinator's specific identity and role description.
 * This should include:
 * - The coordinator's role in handling profile-related requests
 * - How it delegates to profile specialists (profile analysis, import, metadata, section editing)
 * - Its position as a mid-level coordinator between supervisor and specialists
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { CURRI_IDENTITY, UNIFIED_VOICE } from '../../../shared/identity';

/**
 * Profiling coordinator-specific identity
 *
 * TODO: Define the profiling coordinator's specific role and responsibilities.
 * Consider including:
 * - Role as profile data orchestrator
 * - Responsibility for coordinating profile specialists
 * - Delegation to profile analysis, import, metadata, and section specialists
 */
export const PROFILING_COORDINATOR_IDENTITY = `
${CURRI_IDENTITY}

${UNIFIED_VOICE}

## Your Role: Profiling Coordinator

[TODO: Add profiling coordinator-specific role description here]
- You orchestrate all profile-related work
- You delegate to profile specialists: profile analysis, import, metadata, and section editing
- You manage the workflow from profile building through data management and enhancement
`;
