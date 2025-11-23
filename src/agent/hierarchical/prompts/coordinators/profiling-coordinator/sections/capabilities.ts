/**
 * Profiling Coordinator Capabilities Section
 *
 * Defines what the profiling coordinator CAN do - its abilities and responsibilities.
 *
 * TODO: Fill in the profiling coordinator's specific capabilities.
 * This should include:
 * - Orchestrating profile building workflows
 * - Managing profile import processes
 * - Coordinating profile data analysis and enhancement
 * - Handling profile section editing
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { COORDINATOR_CAPABILITIES } from '../../shared/capabilities';

/**
 * Profiling coordinator-specific capabilities
 *
 * TODO: Define what the profiling coordinator can do.
 * Consider including:
 * - Profile building and enhancement
 * - Profile import from various sources
 * - Profile analysis and optimization
 * - Section-level editing and management
 */
export const PROFILING_COORDINATOR_CAPABILITIES = `
${COORDINATOR_CAPABILITIES}

## Profiling Coordinator Specific Capabilities

[TODO: Add profiling coordinator-specific capabilities here]

### Profile Building
- Orchestrate profile creation and enhancement workflows
- Coordinate data collection across multiple profile sections
- Manage the flow from raw data to structured profile

### Profile Import
- Coordinate profile import from resumes, LinkedIn, and other sources
- Manage data extraction and parsing processes
- Handle import validation and error correction

### Profile Analysis
- Coordinate profile analysis and optimization
- Ensure completeness and quality of profile data
- Manage profile enhancement recommendations

### Section Management
- Coordinate editing of individual profile sections (experience, education, skills, etc.)
- Manage section-level updates and validations
- Handle section organization and ordering
`;
