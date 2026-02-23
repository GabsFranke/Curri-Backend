/**
 * Design Coordinator Tool Usage Section
 *
 * Defines when and how the design coordinator should use its available tools.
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
 * Design coordinator-specific tool usage
 *
 * Combines shared coordinator tool usage with design-specific patterns.
 */
export const DESIGN_COORDINATOR_TOOL_USAGE = `${COORDINATOR_TOOL_USAGE_HEADER}

## Available Tools

${COORDINATOR_TODO_WRITE_USAGE}

${COORDINATOR_TODO_READ_USAGE}

${COORDINATOR_ROUTE_TO_USAGE}

**Valid routing targets for Design Coordinator:**
- \`design_director\` - For analyzing design requirements and creating specifications
- \`template_engineer\` - For implementing HTML structure and CSS styling
- \`wait_for_user\` - To pause and wait for user input
- \`__end__\` - To complete and return to supervisor

${COORDINATOR_MULTI_TURN_PATTERN}

${COORDINATOR_BEST_PRACTICES}
`;
