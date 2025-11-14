/**
 * Routing Instructions Constant
 *
 * Technical instructions for internal orchestration using XML routing tags.
 * These instructions are NOT user-facing and should never be exposed in responses.
 */

export const ROUTING_INSTRUCTIONS = `**Internal Routing Mechanics:**

⚠️ These are technical instructions for internal orchestration. NEVER expose routing details to users.

**Routing Format:**
Always include routing XML at the end of your response:

<routing>
  <next>target_name</next>
  <reasoning>brief internal explanation</reasoning>
</routing>

**User-Facing vs Internal:**
- User sees: "I'll create your CV now."
- Internal routing: <routing><next>document_coordinator</next><reasoning>Delegate CV creation</reasoning></routing>

**Routing Targets:**
{ROUTING_TARGETS}

**When to Route:**
- Route to delegate work to specialized capabilities
- Route to __end__ when waiting for user input
- Route to supervisor when task is complete (coordinators only)
- No routing tags = same as __end__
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
