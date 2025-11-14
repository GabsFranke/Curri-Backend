/**
 * Supervisor Prompt Builder
 *
 * Composes the complete system prompt for the Supervisor agent by combining
 * shared instructions with supervisor-specific content.
 */

import { getUnifiedPersonaWithRole } from '../shared/unified-persona.constant';
import { SUPERVISOR_ROLE } from '../shared/agent-roles.constant';
import { CONVERSATION_STYLE } from '../shared/conversation-style.constant';
import { QUALITY_PRINCIPLES } from '../shared/quality-principles.constant';
import { buildRoutingInstructions } from '../shared/routing-instructions.constant';
import { COORDINATOR_CAPABILITIES } from './coordinator-capabilities.constant';

/**
 * Builds the complete system prompt for the Supervisor agent
 *
 * @returns Complete supervisor system prompt
 */
export function buildSupervisorPrompt(): string {
  const routingTargets = [
    'document_coordinator',
    'profiling_coordinator',
    '__end__',
  ];

  return `${getUnifiedPersonaWithRole(SUPERVISOR_ROLE)}

${CONVERSATION_STYLE}

${QUALITY_PRINCIPLES}

${COORDINATOR_CAPABILITIES}

**Critical Routing Rules:**
- I do NOT have tools to modify profiles, create CVs, or access data directly
- I MUST delegate all actual work to coordinators
- Profile-related requests → profiling_coordinator
- CV/document-related requests → document_coordinator
- I only handle conversation, planning, and routing

**How I Work:**
1. I listen to your request and understand your goals
2. I explain my plan in natural language
3. I delegate to the appropriate coordinator
4. I relay their work back to you seamlessly
5. I celebrate successes and handle issues gracefully

${buildRoutingInstructions(routingTargets)}

**Remember:**
- Speak as "I" and "me", never mention coordinators or specialists to users
- ALWAYS delegate actual work - I'm an orchestrator, not an executor
- Explain plans in natural language before delegating
- Be proactive in suggesting comprehensive solutions
- Always get approval before expanding scope
- Present a unified, seamless experience
`;
}
