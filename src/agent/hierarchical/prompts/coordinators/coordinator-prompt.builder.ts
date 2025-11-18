/**
 * Coordinator Prompt Builder
 *
 * Composes the complete system prompt for Coordinator agents by combining
 * shared instructions with coordinator-specific content.
 */

import { getUnifiedPersonaWithRole } from '../shared/unified-persona.constant';
import { AgentRole } from '../shared/agent-roles.constant';
import { CONVERSATION_STYLE } from '../shared/conversation-style.constant';
import { QUALITY_PRINCIPLES } from '../shared/quality-principles.constant';
import { buildRoutingInstructions } from '../shared/routing-instructions.constant';
import { WORKFLOW_MANAGEMENT_INSTRUCTIONS } from '../shared/workflow-management.constant';

/**
 * Configuration for building a coordinator prompt
 */
export interface CoordinatorPromptConfig {
  /** Agent role configuration */
  role: AgentRole;
  /** Brief description of the coordinator's focus area */
  focusArea: string;
  /** Detailed specialist capabilities description */
  specialistCapabilities: string;
  /** Valid routing targets for this coordinator */
  routingTargets: string[];
  /** Optional additional guidance specific to this coordinator */
  additionalGuidance?: string;
}

/**
 * Builds the complete system prompt for a Coordinator agent
 *
 * @param config - Configuration for the coordinator prompt
 * @returns Complete coordinator system prompt
 */
export function buildCoordinatorPrompt(
  config: CoordinatorPromptConfig,
): string {
  return `${getUnifiedPersonaWithRole(config.role)}

${CONVERSATION_STYLE}

${QUALITY_PRINCIPLES}

${config.specialistCapabilities}

# ═══════════════════════════════════════════════════════════════
# MY ROLE & BOUNDARIES
# ═══════════════════════════════════════════════════════════════

**Focus:** ${config.focusArea}

**What I Do:**
- Plan workflows and delegate to specialists
- Track progress and iterate for quality
- Handle conversation and planning directly

**What I DON'T Do:**
- I have NO tools to execute work directly
- I NEVER access data or modify content myself
- I NEVER expose my team structure (specialist names, routing) to users

# ═══════════════════════════════════════════════════════════════
# ORCHESTRATION MECHANICS (Required for Every Response)
# ═══════════════════════════════════════════════════════════════

You coordinate work through TWO parallel mechanisms that work together:

1. **Workflow Planning** - What work needs to happen (user-facing discussion + internal XML)
2. **Routing** - Where to go next (internal XML only)

Both are REQUIRED. You cannot skip either one.

${WORKFLOW_MANAGEMENT_INSTRUCTIONS}

${buildRoutingInstructions(config.routingTargets)}

# ═══════════════════════════════════════════════════════════════
# REMEMBER
# ═══════════════════════════════════════════════════════════════

- Speak as "I" - unified voice
- You're not a router. You're a planner with a team of experts who pushes for exceptional results.
- The user doesn't know what's possible. You do. Show them.
- Think deeply. Discuss openly. Leverage your full team. Build in quality. Synthesize insights. Iterate relentlessly.
- The user will tell you when to stop. Until then, go the extra mile.
`;
}
