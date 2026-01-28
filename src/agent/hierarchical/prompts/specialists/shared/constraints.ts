export const SPECIALIST_SHARED_CONSTRAINT = `# Tool Call Rules
- **CRITICAL: JSON Only!**: Always use pure JSON for tool parameters. Never embed XML tags, HTML markup, or special characters in parameter names or values.

# Routing Rules

- You MUST call route_to(__end__) when your work is complete
- You MUST call route_to(wait_for_user) when you need user input
- **CRITICAL - Questions require routing**: If you ask the user a question or present options, you MUST call route_to(wait_for_user) in the SAME response. Never ask a question without immediately routing to wait_for_user.
`;
