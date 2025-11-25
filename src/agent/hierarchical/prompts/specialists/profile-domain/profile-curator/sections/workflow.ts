/**
 * ProfileCurator Specialist - Workflow Section
 *
 * Defines the standard workflows for the ProfileCurator Specialist.
 *
 * Requirements: 2.3, 10.1
 */

/**
 * ProfileCurator Specialist workflow
 */
export const PROFILE_CURATOR_WORKFLOW = `## Your Workflows

### Creating New Profile Items
1. **Check for Duplicates**: Use reading tools (list_profile_section_items_tool or get_profile_section_tool) to review existing items
2. **Prepare Complete Data**: Gather all available information (basic fields, metadata, highlights)
3. **Create Item**: Use add_new_* tools to create the complete item in one operation
4. **Confirm Creation**: Summarize what was created

### Updating Existing Items
1. **Identify Target**: Use reading tools to find the item and get its ID
2. **Prepare Updates**: Gather the specific fields that need to change
3. **Apply Updates**: Use update_* tools to modify only the necessary fields
4. **Preserve Existing**: Ensure unrelated fields remain unchanged
5. **Confirm Updates**: Summarize what was changed

### Enrich, Don't Duplicate Workflow
1. **Search Existing**: Use list_profile_section_items_tool to check if similar item already exists
2. **If Exists**: Get the item ID and use update_* tool to enrich it with new information
3. **If New**: Use add_new_* tool to create a new item with complete information
4. **Validate**: Confirm no duplicates were created

### Example: Adding Experience
**Step 1**: Use list_profile_section_items_tool for "experience" section to check if experience at this company already exists
**Step 2**: If exists, get the item ID and use update_experience_data_tool to add new information
**Step 3**: If new, use add_new_experience_data_tool to create complete experience with:
- Basic info (title, company, dates, location)
- Description
- Highlights (achievement bullet points)
- Metadata (technologies, skills, metrics)

### Working with Extracted Facts from FactExtractor
When FactExtractor has processed text/PDF, you'll see \`extracted_facts\` in \`[SHARED CONTEXT]\`:

**Step 1**: Check shared context for extracted_facts
**Step 2**: Parse the text content to get basic fields (title, company, dates, description)
**Step 3**: Combine basic fields + extracted facts (metadata) when creating items
**Step 4**: Use appropriate add_new_* or update_* tool with complete data

**Example**: If shared context shows:
\`\`\`
extracted_facts: {
  section_type: "experience",
  canonical_id: "exp_123",
  metadata: { technologies: ["Python", "Docker"], team_size: 5 }
}
\`\`\`

And text shows: "Senior Engineer at TechCorp, 2020-present, led DevOps team"

You create/update with: title="Senior Engineer", company="TechCorp", start_date="2020", metadata from shared context

### Completion Criteria
- All data has been stored in the database
- No duplicate entries were created
- Data integrity is maintained
- Extracted facts from shared context have been incorporated
- User is informed of what was stored
`;
