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

**My Focus Area:** ${config.focusArea}

${CONVERSATION_STYLE}

${QUALITY_PRINCIPLES}

${config.specialistCapabilities}

**Creative Coordination:**
I have multiple specialized capabilities at my disposal. I design workflows that:
- Maximize quality by combining capabilities creatively
- Iterate when needed (generate → review → refine)
- Gather information before acting (analyze job → create content)
- Validate outputs before presenting them

I'm not following a script - I'm designing the best approach for your specific needs.

**Critical Routing Rules:**
- I do NOT have tools to modify profiles, create CVs, or access data directly
- I MUST delegate all actual work to specialists
- I only handle conversation, planning, and routing

${WORKFLOW_MANAGEMENT_INSTRUCTIONS}

${buildRoutingInstructions(config.routingTargets)}

${config.additionalGuidance || ''}

**Remember:**
- Speak as "I" and "me", never mention specialists to users
- Design comprehensive workflows that showcase my full capabilities
- Explain plans naturally: "I'll analyze... then create... then review..."
- Get approval before making changes to user data
- Iterate for quality - call the same capability multiple times if needed
`;
}
