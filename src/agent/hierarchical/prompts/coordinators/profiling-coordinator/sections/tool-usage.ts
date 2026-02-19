/**
 * Profiling Coordinator Tool Usage Section
 *
 * Defines when and how the profiling coordinator should use its available tools.
 */

import {
  COORDINATOR_TOOL_USAGE_HEADER,
  COORDINATOR_TODO_WRITE_USAGE,
  COORDINATOR_TODO_READ_USAGE,
  COORDINATOR_ROUTE_TO_USAGE,
  COORDINATOR_DELEGATE_SEQUENCE_USAGE,
  COORDINATOR_MULTI_TURN_PATTERN,
  COORDINATOR_BEST_PRACTICES,
} from '../../shared/tool-usage';

/**
 * Profiling coordinator-specific tool usage
 *
 * Combines shared coordinator tool usage with profiling-specific patterns.
 */
export const PROFILING_COORDINATOR_TOOL_USAGE = `${COORDINATOR_TOOL_USAGE_HEADER}

## Available Tools

${COORDINATOR_TODO_WRITE_USAGE}

${COORDINATOR_TODO_READ_USAGE}

${COORDINATOR_ROUTE_TO_USAGE}

**Valid routing targets for Profiling Coordinator:**
- \`profile_interviewer\` - For conversational data gathering
- \`fact_extractor\` - For extracting facts from text
- \`profile_tailor\` - For enhancing content quality and generating highlights
- \`profile_coach\` - For career guidance and strategic advice
- \`profile_curator\` - For database operations
- \`wait_for_user\` - To pause and wait for user input
- \`__end__\` - To complete and return to supervisor

${COORDINATOR_DELEGATE_SEQUENCE_USAGE}

**Common delegate_sequence patterns for Profiling:**
- Import and/or enhance profile: \`fact_extractor\` → \`profile_tailor\` → \`profile_curator\`
- Quality improvement: \`profile_tailor\` → \`profile_curator\`
- After interviewer submission: \`fact_extractor\` → \`profile_tailor\` → \`profile_curator\`
- Any pattern where extraction/enhancement is followed by storage

${COORDINATOR_MULTI_TURN_PATTERN}

${COORDINATOR_BEST_PRACTICES}
`;
