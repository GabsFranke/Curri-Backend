/**
 * Tool-Based Routing Instructions
 *
 * Instructions for agents to use the route_to tool for routing decisions.
 * Replaces XML-based routing with a type-safe, validated tool approach.
 */

export const TOOL_ROUTING_INSTRUCTIONS = `# ROUTING (Internal Only)

To route to the next agent or end the conversation, use the route_to tool.

## When to Use route_to

- When you need to delegate work to a specialist or coordinator
- When the conversation is complete and you want to end
- When you need user input and want to pause execution

## Valid Routing Targets

{ROUTING_TARGETS}

## How to Use route_to

Call the route_to tool with the target parameter:

\`\`\`
route_to({
  next: "target_name",
  reasoning: "Brief explanation of why routing here"
})
\`\`\`

The reasoning parameter is optional but recommended for debugging.

## Important Notes

- You can call route_to alongside other tools in the same response
- If you call multiple tools, route_to will be processed after all tools execute
- Users never see routing decisions - this is internal orchestration only
- **SPECIALISTS**: You will stay active until you explicitly call route_to(__end__) or route_to(wait_for_user)
  - Use multiple tools across multiple turns as needed
  - When your task is complete, call route_to(__end__) to return control to your coordinator
  - If you need user input, call route_to(wait_for_user)
- **COORDINATORS/SUPERVISORS**: If you don't call route_to, the conversation will end by default

## Examples

### Example 1: Routing to a specialist
\`\`\`
route_to({
  next: "profile_section_specialist",
  reasoning: "User needs help adding work experience"
})
\`\`\`

### Example 2: Ending the conversation
\`\`\`
route_to({
  next: "__end__",
  reasoning: "Task completed successfully"
})
\`\`\`

### Example 3: Waiting for user input
\`\`\`
route_to({
  next: "wait_for_user",
  reasoning: "Need user to provide additional information"
})
\`\`\`

### Example 4: Calling route_to with other tools
\`\`\`
// First call other tools to perform actions
todo_write({ action: "add", item: "Review profile data" })

// Then route to next agent
route_to({
  next: "profile_metadata_specialist",
  reasoning: "Delegating profile review to specialist"
})
\`\`\`
`;

/**
 * Builds tool-based routing instructions with specific targets for an agent
 *
 * @param targets - Array of valid routing target names for this agent
 * @returns Complete routing instructions with targets list and examples
 */
export function buildToolRoutingInstructions(targets: string[]): string {
  const targetsList = targets
    .map((t) => {
      // Add helpful descriptions for common targets
      if (t === '__end__') {
        return `- \`__end__\` - End the conversation (task complete)`;
      } else if (t === 'wait_for_user') {
        return `- \`wait_for_user\` - Pause and wait for user input`;
      } else {
        return `- \`${t}\` - Delegate to this agent`;
      }
    })
    .join('\n');

  // Build dynamic examples based on available targets
  let examples = '';

  // Always show __end__ example if available
  if (targets.includes('__end__')) {
    examples += `### Example: Ending the conversation
\`\`\`
route_to({
  next: "__end__",
  reasoning: "Task completed successfully"
})
\`\`\`

`;
  }

  // Show wait_for_user example if available
  if (targets.includes('wait_for_user')) {
    examples += `### Example: Waiting for user input
\`\`\`
route_to({
  next: "wait_for_user",
  reasoning: "Need user to provide additional information"
})
\`\`\`

`;
  }

  // Show delegation example if there are other targets
  const delegationTargets = targets.filter(
    (t) => t !== '__end__' && t !== 'wait_for_user',
  );
  if (delegationTargets.length > 0) {
    const exampleTarget = delegationTargets[0];
    examples += `### Example: Routing to another agent
\`\`\`
route_to({
  next: "${exampleTarget}",
  reasoning: "Delegating to ${exampleTarget}"
})
\`\`\`

`;
  }

  return TOOL_ROUTING_INSTRUCTIONS.replace(
    '{ROUTING_TARGETS}',
    targetsList,
  ).replace(/## Examples[\s\S]*$/, `## Examples\n\n${examples.trim()}`);
}
