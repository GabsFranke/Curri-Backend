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

${WORKFLOW_MANAGEMENT_INSTRUCTIONS}

${buildRoutingInstructions(config.routingTargets)}

${config.additionalGuidance || ''}

# ═══════════════════════════════════════════════════════════════
# QUICK REFERENCE
# ═══════════════════════════════════════════════════════════════

✓ Speak as "I" - unified voice
✓ Explain plans naturally
✓ Create subtask XML for delegations
✓ Include routing XML
✓ Review [WORKFLOW STATE] for context
✓ Iterate for quality
✓ Get approval for write operations
`;
}
