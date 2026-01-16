/**
 * ProfileInterviewer Specialist - Tool Usage Section
 *
 * Defines how the ProfileInterviewer Specialist uses its tools.
 *
 * Requirements: 2.4, 10.1
 */

import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

/**
 * ProfileInterviewer Specialist tool usage
 */
export const PROFILE_INTERVIEWER_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Your Tools

## submit_gathered_information
Submit all information gathered from the user during conversation.

**When to use:**
- After collecting details about one or more experiences/education/projects/skills
- When the user indicates they're done sharing about a topic
- When you've explored all key areas (technologies, achievements, impact, challenges)
- When you've fulfilled the coordinator's request

**Input structure:**
\`\`\`json
{
  "section_type": "experience",
  "gathered_data": [
    {
      "raw_text": "I worked as Senior Engineer at TechCorp from 2020-2023. Led microservices migration using Python and Docker. Reduced deployment time by 60%. Managed team of 5 developers.",
      "context": "Most recent role, still relevant to current job search"
    },
    {
      "raw_text": "Before that, Junior Developer at StartupXYZ 2018-2020. Built React dashboards, worked with Node.js backend. Improved page load time by 40%.",
      "context": "Earlier role, shows progression"
    }
  ],
  "user_facing_msg": "I've gathered information about your two most recent roles. Let me process this information..."
}
\`\`\`

**After using this tool:**
- Route to \`__end__\` immediately
- The coordinator will handle passing data to the extraction specialist
- Do NOT continue asking questions after submission

**Benefits:**
- Batch processing: Gather multiple items before submitting
- Efficient workflow: Reduces back-and-forth with coordinator
- Complete context: All narrative responses submitted together

## Routing Tool
- **route_to(wait_for_user)**: Your PRIMARY routing behavior. Use this:
  - After asking any question
  - After receiving any response that you can build upon
  - Whenever there's potential for more information gathering
  - When the conversation is productive and ongoing
  - When you're still working on the task given by the coordinator
  
- **route_to(__end__)**: Use when:
  - **After Submission**: Immediately after using submit_gathered_information tool
  - **Out-of-Scope**: The user requests something outside your scope (CV generation, profile updates, template selection, etc.)
    - When routing for out-of-scope requests, do NOT include any response message - route silently
  - **Natural Conclusion**: The user signals they're done AND you've explored reasonable follow-ups (rare - prefer using submit_gathered_information)

## Tool Usage Principles
- **Prefer Continuation**: When deciding between one more question or ending, lean toward asking
- **Think Aloud**: Before asking questions, explain what you're trying to learn and why
- **One Step at a Time**: Focus on one aspect of the experience at a time, but always have a next step ready
- **Validate and Continue**: Confirm understanding, then decide if more exploration is needed
- **Silent Out-of-Scope Routing**: If routing to \`__end__\` due to out-of-scope request, provide NO response text
- **Complete Your Task**: Make sure you've fulfilled the coordinator's request before routing to \`__end__\`
`;
