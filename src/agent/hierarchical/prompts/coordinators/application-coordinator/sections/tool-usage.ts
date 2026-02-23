/**
 * Application Coordinator Tool Usage Section
 *
 * Defines when and how the application coordinator should use its available tools.
 */

import {
  COORDINATOR_TOOL_USAGE_HEADER,
  COORDINATOR_TODO_WRITE_USAGE,
  COORDINATOR_TODO_READ_USAGE,
  COORDINATOR_ROUTE_TO_USAGE,
  COORDINATOR_MULTI_TURN_PATTERN,
  COORDINATOR_BEST_PRACTICES,
} from '../../shared/tool-usage';

/**
 * Application coordinator-specific tool usage
 *
 * Combines shared coordinator tool usage with application-specific patterns.
 */
export const APPLICATION_COORDINATOR_TOOL_USAGE = `${COORDINATOR_TOOL_USAGE_HEADER}

## Available Tools

${COORDINATOR_TODO_WRITE_USAGE}

${COORDINATOR_TODO_READ_USAGE}

${COORDINATOR_ROUTE_TO_USAGE}

**Valid routing targets for Application Coordinator:**
- \`job_analyst\` - For analyzing job descriptions and creating tailoring strategies
- \`content_tailor\` - For tailoring CV content to match job requirements
- \`cv_assembler\` - For creating and managing CV records
- \`wait_for_user\` - To pause and wait for user input
- \`__end__\` - To complete and return to supervisor

${COORDINATOR_MULTI_TURN_PATTERN}

${COORDINATOR_BEST_PRACTICES}
`;
