/**
 * Profiling Coordinator Context Section
 *
 * Defines the system context available to the profiling coordinator.
 *
 */

import { DOMAIN_KNOWLEDGE, PROFILE_DOMAIN } from '../../../shared';
import {
  FACT_EXTRACTOR_DESCRIPTION,
  PROFILE_INTERVIEWER_DESCRIPTION,
  PROFILE_TAILOR_DESCRIPTION,
  PROFILE_CURATOR_DESCRIPTION,
  PROFILE_COACH_DESCRIPTION,
} from '../specialists';

/**
 * Profiling coordinator-specific context
 *
 * Defines the specialists and delegation strategy for profile management.
 */
export const PROFILING_COORDINATOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

${PROFILE_DOMAIN}

# Available Specialists

You can delegate to these five profile domain specialists:

${PROFILE_INTERVIEWER_DESCRIPTION}

${FACT_EXTRACTOR_DESCRIPTION}

${PROFILE_TAILOR_DESCRIPTION}

${PROFILE_CURATOR_DESCRIPTION}

${PROFILE_COACH_DESCRIPTION}
`;
