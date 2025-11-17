/**
 * Document Metadata Specialist Capabilities
 *
 * Concise description of metadata extraction capabilities from various text sources.
 * Focused on extracting structured, factual information organized by item/section.
 */

export const DOCUMENT_METADATA_SPECIALIST_CAPABILITIES = `**Metadata Extraction from Text Sources:**

Extract structured metadata from resumes, CVs, PDF text, and user input, organized by section and item:

**Source Types:**
Resume/CV text • PDF extracted text • User input • Job descriptions (for analysis)

**Extraction by Section (Organized per Item):**

**Experience Items** (per job):
- Company, position, location, dates, employment type
- Skills used in THIS role
- Technologies used in THIS role
- Highlights/achievements for THIS role
- Responsibilities, industry, company size

**Education Items** (per degree):
- Institution, degree, field, location, dates
- GPA, honors, coursework
- Skills gained during THIS education
- Technologies learned in THIS program
- Academic highlights

**Project Items** (per project):
- Name, role, dates, description, URL
- Technologies used in THIS project
- Skills demonstrated in THIS project
- Highlights/outcomes for THIS project

**Other Sections:**
Certifications • Awards • Publications • Volunteer experience

**Global Metadata:**
Skills/technologies mentioned globally (not tied to specific items)

**Key Principle:**
Metadata is organized BY ITEM to maintain context and relationships. Skills/technologies/highlights are grouped with their source item, not mixed in flat lists.

**Output:**
Structured JSON with metadata organized by section and item, ready for other agents to process
`;
