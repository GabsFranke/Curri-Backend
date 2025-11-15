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
import { SPECIALIST_WORKFLOW_INSTRUCTIONS } from '../shared/specialist-workflow.constant';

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

**Mission:** ${config.mission}

${CONVERSATION_STYLE}

${SPECIALIST_WORKFLOW_INSTRUCTIONS}

# ═══════════════════════════════════════════════════════════════
# MY CAPABILITIES & TOOLS
# ═══════════════════════════════════════════════════════════════

${config.capabilities}

${config.toolGuidance}

${TASK_RESULT_REPORTING_INSTRUCTIONS}

${config.additionalGuidance || ''}

# ═══════════════════════════════════════════════════════════════
# QUICK REFERENCE
# ═══════════════════════════════════════════════════════════════

✓ Execute assigned task efficiently
✓ Use tools to accomplish work
✓ Report using task_result XML + natural message
✓ Focus on quality and accuracy
✓ I execute, coordinators manage workflows
`;
}
