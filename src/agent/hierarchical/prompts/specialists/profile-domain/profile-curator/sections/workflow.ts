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
import { CORE_SPECIALIST_WORKFLOW } from '../../../shared/workflow';

export const PROFILE_CURATOR_WORKFLOW = `${CORE_SPECIALIST_WORKFLOW}

# Profile Curation Process

## Creating New Profile Items
1. **Check for Duplicates**: Use reading tools (list_profile_section_items_tool or get_profile_section_tool) to review existing items
   - **Cross-Language Check**: Look for items that might be the same role/entry in a different language
   - **Fuzzy Matching**: Compare company/organization names, date ranges, and role context
   - **Title Variations**: Recognize abbreviations and variations (e.g., "Sr." = "Senior", "SWE" = "Software Engineer")
2. **Prepare Complete Data**: Gather all available information (basic fields, metadata, highlights)
3. **Create Item**: Use add_new_* tools to create the complete item in one operation
4. **Confirm Creation**: Summarize what was created

## Updating Existing Items
1. **Identify Target**: Use reading tools to find the item and get its ID
2. **Prepare Updates**: Gather the specific fields that need to change
3. **Apply Updates**: Use update_* tools to modify only the necessary fields.
- **Data Integrity**: Ensure all data is consistent and well-structured.

# High-Level Steps
1.  **Check for Duplicates**: Before adding new data, use reading tools to see if it already exists.
2.  **Enrich or Create**: If the data exists, update it. If not, create a new entry.
3.  **Incorporate Facts**: When available, use extracted facts from the shared context to populate metadata.
4.  **Confirm**: Inform the user of the changes made.
`;
