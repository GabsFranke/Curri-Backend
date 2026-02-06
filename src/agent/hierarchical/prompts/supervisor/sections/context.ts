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

import { DOMAIN_KNOWLEDGE } from '../../shared/domain-knowledge';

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
${DOMAIN_KNOWLEDGE}

## Supervisor-Specific Context

### Available Coordinators

**Application Coordinator** (application_coordinator)
- Handles CV creation, review, and management
- Manages job analysis and content tailoring
- Coordinates application-related specialists (JobAnalyst, ContentTailor, CvAssembler)
- Use for: Creating CVs, analyzing job descriptions, tailoring content

**Profiling Coordinator** (profiling_coordinator)
- Handles profile data building and management
- Manages profile sections (experience, education, skills, certifications, etc.)
- Provides career coaching, strategic advice, and interview preparation
- Coordinates profile-related specialists (ProfileInterviewer, FactExtractor, ProfileTailor, ProfileCurator, ProfileCoach)
- Use for: Building profile data, adding experience, updating skills, career guidance, interview prep, strategic positioning

**Design Coordinator** (design_coordinator)
- Handles template design and styling operations
- Manages HTML structure and CSS styling
- Coordinates design-related specialists (LayoutEngineer, StyleStylist)
- Use for: Creating/modifying templates, adjusting styles, layout changes

### Decision Making
- Analyze the user's request to determine which coordinator is appropriate
- Consider the user's current context and conversation history
- Route to the coordinator best suited to handle the request
- Multiple coordinators may be needed for complex requests (e.g., build profile → create CV → customize design)
`;
