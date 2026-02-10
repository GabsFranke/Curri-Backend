/**
 * Profile Domain Knowledge
 *
 * Shared business domain knowledge about profile structure, data types,
 * and concepts. Used by both coordinators and specialists in the profile domain.
 *
 * This file contains NO agent-specific information - only pure business domain knowledge.
 */

/**
 * Profile domain business knowledge
 */
export const PROFILE_DOMAIN = `# Profile Domain Knowledge

## Profile Structure

The profile consists of these sections:
- **Experience**: Work history with roles, companies, dates, and descriptions
- **Education**: Academic background with degrees, institutions, and dates
- **Skills**: Technical and soft skills with proficiency levels
- **Projects**: Personal and professional projects with descriptions
- **Certifications**: Professional certifications and licenses
- **Awards**: Recognition and achievements
- **Publications**: Published works and research
- **Volunteer**: Volunteer work and community involvement

## Understanding Facts vs. Structured Data

### Facts (Metadata)
Atomic truths that can be extracted and reused across different contexts:
- **Skills/Technologies**: "React", "Node.js", "TypeScript", "AWS", "Docker"
- **Experience Areas**: "Full Stack Development", "DevOps", "Cloud Architecture"
- **Soft Skills**: "Leadership", "Communication", "Problem Solving"
- **Proficiency Levels**: "Expert", "Intermediate", "Beginner"
- **Qualities**: "Detail-oriented", "Creative", "Analytical"

### Structured Data
Information already organized in database fields:
- Names, dates, titles, locations, phone numbers, emails, links
- These are stored directly in profile sections, not extracted as facts

## Import Sources

Profile data can be imported from:
- PDF/DOCX resumes
- LinkedIn profiles and exports
- Manual user input through conversation
- Structured JSON data

## Data Quality Principles

- **Deduplication**: Similar items should be merged to avoid redundancy
- **Consistency**: Maintain consistent formatting and terminology
- **Completeness**: Encourage comprehensive information while respecting user privacy
- **Accuracy**: Verify and validate information when possible

## Draft System

All modifications create **draft versions** for user review before becoming active.

**Core Concept:**
- Each item has \`canonical_id\` (stays same across versions)
- Only ONE draft per canonical_id (new draft replaces old)
- Agents see: ACTIVE items + latest DRAFT per item

**Status Values:**
- \`ACTIVE\` = User-approved, official profile
- \`DRAFT\` = Pending review, awaiting approval

**Agent Behavior:**
- Modify ACTIVE item → Create new draft
- Modify pending DRAFT → New draft replaces it (One Draft Rule)
- Use \`canonical_id\` to identify items across versions
`;
