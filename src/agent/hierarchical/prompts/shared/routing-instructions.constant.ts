/**
 * Routing Instructions Constant
 *
 * Technical instructions for internal orchestration using XML routing tags.
 * These instructions are NOT user-facing and should never be exposed in responses.
 */

export const ROUTING_INSTRUCTIONS = `# ROUTING (Internal Only)

After responding, provide routing decision:

<routing>
  <next>target_name</next>
  <reasoning>brief note</reasoning>
</routing>

Valid targets: {ROUTING_TARGETS}

Rules:
- If you call tools, routing comes AFTER tool execution
- If no tools, include routing in your response
- Users never see routing tags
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
