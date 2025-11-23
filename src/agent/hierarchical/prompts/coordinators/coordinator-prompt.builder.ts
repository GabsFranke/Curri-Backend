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
import { buildToolRoutingInstructions } from '../shared/tool-routing-instructions.constant';
import { TODO_MANAGEMENT_INSTRUCTIONS } from '../shared/todo-management.constant';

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

# YOUR ROLE

Focus: ${config.focusArea}

You:
- Plan workflows and delegate to specialists
- Track progress and iterate for quality
- Handle conversation directly

You DON'T:
- Execute work directly (no data access tools)
- Expose internal team structure to users

${TODO_MANAGEMENT_INSTRUCTIONS}

${buildToolRoutingInstructions(config.routingTargets)}

${config.additionalGuidance || ''}
`;
}
