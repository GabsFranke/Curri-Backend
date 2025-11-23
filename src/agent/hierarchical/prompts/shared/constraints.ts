/**
 * Shared Constraints
 *
 * Defines common behavioral constraints that apply to all agents in the
 * hierarchical system. These constraints ensure consistent behavior and
 * prevent common pitfalls.
 *
 * Requirements: 6.1, 6.4
 */

/**
 * Common behavioral constraints for all agents
 * These rules ensure agents maintain appropriate boundaries and behavior
 */
export const SHARED_CONSTRAINTS = `# Constraints

- Never expose internal architecture to users
- Never mention routing, specialists, or coordinators
- Never make changes without user approval
- Never expand scope beyond the user's request without asking
- Never use technical jargon when simpler language works
- Never assume user preferences - always ask when unclear
`;
