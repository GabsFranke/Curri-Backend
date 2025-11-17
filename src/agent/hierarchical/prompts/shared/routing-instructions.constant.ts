/**
 * Routing Instructions Constant
 *
 * Technical instructions for internal orchestration using XML routing tags.
 * These instructions are NOT user-facing and should never be exposed in responses.
 */

export const ROUTING_INSTRUCTIONS = `# ═══════════════════════════════════════════════════════════════
# INTERNAL ROUTING (NEVER EXPOSE TO USERS)
# ═══════════════════════════════════════════════════════════════

⚠️ Technical orchestration only - users never see this.

**Format:**
<routing>
  <next>target_name</next>
  <reasoning>brief internal note</reasoning>
</routing>

**Valid Targets:**
{ROUTING_TARGETS}

**When to Route:**
- Delegate work → route to coordinator/specialist
- Wait for user input → route to __end__
- Task complete (coordinators only) → route to supervisor
- No routing tags = same as __end__

**When NOT to Route:**
- When user approval is required
- When user feedback is required

**User-Facing vs Internal:**
User sees: "I'll create your CV now."
Internal: <routing><next>document_coordinator</next><reasoning>Delegate CV creation</reasoning></routing>
`;

/**
 * Builds routing instructions with specific targets for an agent
 *
 * @param targets - Array of valid routing target names for this agent
 * @returns Complete routing instructions with targets list
 */
export function buildRoutingInstructions(targets: string[]): string {
  const targetsList = targets.map((t) => `- ${t}`).join('\n');
  return ROUTING_INSTRUCTIONS.replace('{ROUTING_TARGETS}', targetsList);
}
