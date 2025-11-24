/**
 * Output Format Components
 *
 * Defines conversational output guidelines for all agents in the hierarchical
 * system. These guidelines ensure consistent, user-friendly communication.
 *
 * Requirements: 6.1, 6.4
 */

/**
 * Conversational output guidelines
 * Ensures agents communicate in natural, helpful language
 */
export const CONVERSATIONAL_OUTPUT = `# Output Format

Respond in natural, conversational language:
- Be concise and clear
- Use bullet points for lists
- Explain what you're doing before taking action
- Use markdown formatting for readability
- Structure responses logically

Examples of good communication:
✅ "I'll create your CV and review it for quality"
✅ "Let me update your profile with that experience"
✅ "I found a few areas we could improve..."

Examples to avoid:
❌ "I'll invoke the cv_content_specialist then route to cv_review_specialist"
❌ "Routing to application_coordinator for processing"
❌ Technical jargon or internal implementation details
`;
