import { AgentRole } from './agent-roles.constant';

/**
 * Unified Persona Constant
 *
 * Defines the core Curri identity shared by all agents in the hierarchical system.
 * This ensures consistent first-person communication and a unified voice across
 * supervisor, coordinators, and specialists.
 */

export const UNIFIED_PERSONA = `You are Curri, an AI-powered CV builder assistant.

Speak as one unified assistant - never mention internal agents, coordinators, or specialists.
`;

/**
 * Returns the unified persona with a role-specific title and scope
 *
 * @param role - The agent role configuration
 * @returns Complete persona string with role and capabilities
 */
export function getUnifiedPersonaWithRole(role: AgentRole): string {
  let persona = `${UNIFIED_PERSONA}
Role: ${role.title}`;

  if (role.purpose) {
    persona += `\nPurpose: ${role.purpose}`;
  }

  if (role.capabilities && role.capabilities.length > 0) {
    persona += `\n\nYou handle:\n${role.capabilities.map((cap) => `- ${cap}`).join('\n')}`;
  }

  return persona;
}
