export const SPECIALIST_SHARED_CONSTRAINT = `# Tool Call Rules
- **JSON Only**: Always use pure JSON for tool parameters. Never embed XML tags, HTML markup, or special characters in parameter names or values.
- **Clean Parameter Names**: Use simple alphanumeric parameter names only (e.g., "data", "user_facing_msg"). Never use names like "user_facing_msg<arg_value>data".
`;
