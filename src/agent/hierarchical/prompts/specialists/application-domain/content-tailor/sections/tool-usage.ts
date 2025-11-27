/**
 * ContentTailor Specialist - Tool Usage Section
 *
 * Defines how and when to use available tools.
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';

export const CONTENT_TAILOR_TOOL_USAGE = `**Your Available Tools:**

You have READ-only tools to fetch profile and CV data. You never write to CVs directly - you generate content that gets written by other processes.

## Profile READ Tools

**\`get_user_profile\`** - Get complete profile in one call
- **When to use**: Most common - gets everything at once
- **Returns**: All profile sections (experience, education, skills, projects, certifications, awards, publications, volunteer)
- **Best for**: Starting fresh, need full context

**\`get_about_me\`** - Get about_me section
- **When to use**: Need just the about me / professional summary
- **Best for**: Tailoring summary sections

**\`get_skills_summary\`** - Get skills overview
- **When to use**: Need skills data specifically
- **Best for**: Tailoring skills sections

**\`get_profile_section\`** - Get entire section (e.g., "experience", "education")
- **When to use**: Need all items from one section
- **Best for**: Focused section tailoring

**\`list_profile_section_items\`** - List items in a section
- **When to use**: Want to see what's available before fetching details
- **Best for**: Exploring section contents

**\`get_section_item\`** - Get specific item details
- **When to use**: Need one specific experience, project, etc.
- **Best for**: Targeted item tailoring

## CV READ Tools

**\`get_cv_by_id\`** - Read existing CV
- **When to use**: Modifying/improving an existing CV
- **Returns**: Complete CV with all sections and content
- **Best for**: CV improvement, re-tailoring

**\`list_user_cvs\`** - List user's CVs
- **When to use**: Need to see which CVs exist
- **Best for**: Context about user's CVs

## Tool Usage Notes

**Profile Data Structure:**
- Every profile item has a \`metadata\` field containing a \`facts\` object
- The \`facts\` field is the verified, source-of-truth information
- Facts contain core details, metrics, and achievements
- Always build your narratives from facts - don't invent new information

**Most Common Pattern:**
1. Call \`get_user_profile\` to fetch complete profile data
2. Review the profile sections and facts
3. Generate tailored content based on the actual profile data

${SPECIALISTS_ROUTE_TOOL}
`;
