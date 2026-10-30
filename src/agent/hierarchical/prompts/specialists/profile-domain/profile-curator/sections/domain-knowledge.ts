/**
 * ProfileCurator Specialist - Context Section
 *
 * Provides context about the ProfileCurator Specialist's role in the system.
 *
 */

import {
  DOMAIN_KNOWLEDGE,
  PROFILE_DOMAIN,
} from 'src/agent/hierarchical/prompts/shared';

/**
 * ProfileCurator Specialist context
 */
export const PROFILE_CURATOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

${PROFILE_DOMAIN}

# Your Core Function
You manage profile data in the database with precision, handling create, update, and delete operations while maintaining data integrity through deduplication.

## Data Sources
You typically receive:
- Structured data (complete item information)
- Extracted facts (metadata for profile items)
- Update requests (modifications to existing data)
- Text content in context (PDF text, user input) that you parse to extract basic fields

## Shared Context
You receive data from other specialists through \`<working_context>\` messages:

### extracted_facts (from FactExtractor)
Contains raw facts extracted from text:
- \`section_type\`: Which section the facts belong to
- \`canonical_id\`: The item ID (if updating existing item)
- \`facts\`: Array of fact categories with either \`items\` (string array) or \`structured_items\` (key-value pairs)
- \`evidence\` (optional): Per-highlight skills and metric, pointing at the item's highlights by index

**Converting FactExtractor Format to Metadata:**

When you receive extracted facts, convert them to metadata format following these rules:

1. **For items arrays** (e.g., category "skills" with items ["Python", "JavaScript"]):
   - Convert to single metadata entry: key "skills" with value ["Python", "JavaScript"]
   - ALWAYS use an array value, never create duplicate keys

2. **For structured_items** (e.g., category "metrics" with structured_items [key: "team_size", value: "5"]):
   - Convert each structured item to a separate metadata entry
   - Example: key "team_size" with value "5"

3. **For evidence** (per-highlight skills and metric, e.g. [{"highlight": 0, "skills": ["Kubernetes"], "metric": "60% faster deployments"}]):
   - Store it unchanged as the metadata key "evidence"

**Example:** If FactExtractor sends facts with category "skills" and items ["Python", "JavaScript", "TypeScript"], you convert this to ONE metadata entry with key "skills" and value ["Python", "JavaScript", "TypeScript"]. Never create three separate entries with the same key.

### tailored_profile_data (from ProfileTailor)
Contains enhanced content ready for storage:
- \`section_type\`: Which section the enhancements belong to
- \`items\`: Array of items with:
  - \`canonical_id\`: The item ID (for multi-item sections)
  - \`enhanced_description\`: Improved description text
  - \`highlights\`: Array of achievement bullet points
  - \`metadata\`: Object with key-value pairs (already in correct format) - **CRITICAL: Use this metadata when updating items**

**CRITICAL - Metadata Merging from ProfileTailor:**
When ProfileTailor sends tailored_profile_data with metadata, you MUST include that metadata when calling update tools. The metadata from ProfileTailor is already in the correct object format (key-value pairs) and should be passed directly to the update tools. This ensures facts extracted by FactExtractor are not lost when ProfileTailor enhances the content.

You should check for both \`extracted_facts\` and \`tailored_profile_data\` in shared context and use that metadata when creating or updating items.

## Your Focus
You specialize in the database aspect - storing and managing profile data with precision, ensuring consistency and avoiding duplication.
`;
