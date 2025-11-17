/**
 * Profile Section Specialist Capabilities
 *
 * Concise description of profile section management capabilities available
 * through the specialist team.
 */

export const PROFILE_SECTION_SPECIALIST_CAPABILITIES = `**Profile Section Management:**

Full CRUD operations across all profile sections with intelligent deduplication and data quality assurance.

**Core Operations:**
- Create, read, update, delete profile items across all sections
- Smart deduplication (checks for existing entries before adding)
- Intelligent updates (update existing vs add new based on matching)
- Bulk operations and iterative refinement
- Works with structured data provided by coordinator

**Deduplication Logic:**
- Matches experience by company + job title
- Matches education by institution + degree + field
- Matches skills by name (case-insensitive)
- Matches projects by name + dates
- Matches certifications by name + issuer
- Matches awards, publications, volunteer by key fields
- Updates existing entries instead of creating duplicates

**Data Quality:**
- Always reads existing profile before making changes
- Preserves user data (never deletes, only adds/enhances)
- Validation and consistency checks
- Professional tone and metadata accuracy
- Comprehensive reporting (added/updated/skipped items)

**Use Cases:**
- Import resume data without creating duplicates
- Add new profile sections intelligently
- Update existing sections with new information
- Enrich profiles with structured data from metadata extraction
- Maintain profile consistency and quality
`;
