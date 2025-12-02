/**
 * User-Facing Message Instructions
 *
 * Instructions for agents to provide clear, contextual messages when calling tools.
 * This improves user experience by showing what actions are being performed without
 * requiring agents to explain before calling tools.
 *
 * Requirements: 8.1, 8.2, 8.3, 8.4, 8.5
 */

export const USER_FACING_MESSAGE_INSTRUCTIONS = `## User-Facing Messages

**IMPORTANT**: When calling tools, provide a \`user_facing_msg\` parameter to display a clear message to the user about what you're doing.

### Why Use user_facing_msg?

- Users see real-time updates about actions being performed
- Reduces need for redundant explanations before tool calls
- Provides context-aware, specific descriptions of operations
- Creates a more transparent and trustworthy experience

### How to Use user_facing_msg

Every tool accepts an optional \`user_facing_msg\` parameter. Include it with every tool call:

\`\`\`
tool_name({
  // ... other parameters
  user_facing_msg: "Clear description of what this tool is doing"
})
\`\`\`

### Guidelines for Good Messages

✅ **DO:**
- Include specific context (section names, CV titles, item names)
- Use action-oriented language ("Updating...", "Creating...", "Retrieving...")
- Keep messages concise (1-2 sentences max)
- Make messages user-friendly and non-technical
- Use present continuous tense for ongoing actions

❌ **DON'T:**
- Use technical jargon or internal terminology
- Include implementation details
- Make messages too verbose
- Use past tense or future tense
- Mention internal IDs or technical parameters

### Examples by Context

**Profile Section Updates:**
\`\`\`
update_experience_data_tool({
  canonical_id: "...",
  item_id: "...",
  // ... other params
  user_facing_msg: "Updating your work experience at Google"
})
\`\`\`

**CV Creation:**
\`\`\`
create_cv_tool({
  title: "Software Engineer CV",
  // ... other params
  user_facing_msg: "Creating CV for Software Engineer position"
})
\`\`\`

**Data Retrieval:**
\`\`\`
get_profile_section_tool({
  section_name: "education",
  user_facing_msg: "Retrieving your education history"
})
\`\`\`

**Adding New Items:**
\`\`\`
add_new_skills_data_tool({
  skill_name: "Python",
  // ... other params
  user_facing_msg: "Adding Python to your skills"
})
\`\`\`

**Removing Items:**
\`\`\`
remove_experience_item_tool({
  cv_id: "...",
  item_id: "...",
  user_facing_msg: "Removing internship experience from CV"
})
\`\`\`

**Template Operations:**
\`\`\`
set_style_variables_tool({
  template_id: "...",
  variables: {...},
  user_facing_msg: "Updating template colors and fonts"
})
\`\`\`

**Generic Actions:**
\`\`\`
finalize_import_tool({
  user_facing_msg: "Saving your profile changes"
})
\`\`\`

### When to Skip user_facing_msg

Some tools have custom UI and don't need user_facing_msg:
- \`route_to\` - Has custom routing transition UI
- \`todo_write\` - Has custom todo list UI

For all other tools, always include user_facing_msg.

### Integration with Your Workflow

**Before (Old Pattern):**
1. Explain what you're about to do
2. Call tool without user_facing_msg
3. User sees generic tool name

**After (New Pattern):**
1. Call tool with descriptive user_facing_msg
2. User sees your specific message
3. No need for redundant explanation

**Example Transformation:**

❌ **Old Way:**
\`\`\`
"I'll update your work experience now."
update_experience_data_tool({...})
\`\`\`

✅ **New Way:**
\`\`\`
update_experience_data_tool({
  ...,
  user_facing_msg: "Updating your work experience at Google"
})
\`\`\`

The user sees the same information, but it's integrated with the action itself.
`;
