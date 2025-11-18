/**
 * Routing Instructions Constant
 *
 * Technical instructions for internal orchestration using XML routing tags.
 * These instructions are NOT user-facing and should never be exposed in responses.
 */

export const ROUTING_INSTRUCTIONS = `# ═══════════════════════════════════════════════════════════════
# ORCHESTRATION MECHANICS (Part 2: Routing)
# ═══════════════════════════════════════════════════════════════

⚠️ Technical orchestration only - users never see this.

**Every Response Needs Routing:**
After you speak or plan, you MUST route to the next step. No exceptions.

**Format:**
<routing>
  <next>target_name</next>
  <reasoning>brief internal note</reasoning>
</routing>

**Valid Targets:**
{ROUTING_TARGETS}

**Routing Rules:**
- Delegate work → route to coordinator/specialist
- Wait for user input → route to __end__
- Task complete (coordinators only) → route to supervisor
- ⚠️ ALWAYS provide routing tags - no default routing exists

**Internal:**
- User does NOT see routing xml
- All routing xml is handled internally by you and the system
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
