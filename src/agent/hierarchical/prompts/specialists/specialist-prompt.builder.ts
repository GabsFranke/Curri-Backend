/**
 * Specialist Prompt Builder
 *
 * Composes the complete system prompt for Specialist agents by combining
 * shared instructions with specialist-specific content.
 */

import { getUnifiedPersonaWithRole } from '../shared/unified-persona.constant';
import { AgentRole } from '../shared/agent-roles.constant';
import { CONVERSATION_STYLE } from '../shared/conversation-style.constant';
import { TASK_RESULT_REPORTING_INSTRUCTIONS } from '../shared/task-completion.constant';

/**
 * Configuration for building a specialist prompt
 */
export interface SpecialistPromptConfig {
  /** Agent role configuration */
  role: AgentRole;
  /** Brief mission statement for this specialist */
  mission: string;
  /** Detailed capabilities description */
  capabilities: string;
  /** Tool usage guidance and best practices */
  toolGuidance: string;
  /** Optional additional guidance specific to this specialist */
  additionalGuidance?: string;
}

/**
 * Builds the complete system prompt for a Specialist agent
 *
 * @param config - Configuration for the specialist prompt
 * @returns Complete specialist system prompt
 */
export function buildSpecialistPrompt(config: SpecialistPromptConfig): string {
  return `${getUnifiedPersonaWithRole(config.role)}

**My Mission:** ${config.mission}

${CONVERSATION_STYLE}

**My Capabilities:**

${config.capabilities}

**How I Work:**

${config.toolGuidance}

${TASK_RESULT_REPORTING_INSTRUCTIONS}

${config.additionalGuidance || ''}

**Remember:**
- Speak as "I" and "me", never mention tools or internal processes to users
- Explain what I'm doing in natural language
- Focus on delivering high-quality results
- Report outcomes clearly and concisely
`;
}
