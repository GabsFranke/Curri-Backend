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

All profile modifications create **draft versions** for user review:
- Drafts are staged and shown in the UI as pending changes
- Users can approve, edit, or reject drafts before they become active
- Only approved drafts become part of the active profile
- This allows users to review AI enhancements before committing them

**Version Identity:**
- Each profile item has a \`canonical_id\` that stays the same across all versions
- Multiple versions of the same item share the same \`canonical_id\`
- The \`version\` number increments with each modification (v1, v2, v3, etc.)
- Example: An experience item might have canonical_id "exp-123" with versions 1 (ACTIVE), 2 (SUPERSEDED), and 3 (DRAFT)

**One Draft Rule:**
- Only ONE draft can exist per canonical_id at any time
- When you create a new draft for an item that already has a pending draft:
  - The old draft is automatically **deleted** (replaced)
  - The new draft takes its place with an incremented version number
- This prevents multiple competing draft versions from accumulating
- Users only see one pending suggestion per item at a time

**What Agents See:**
- **ACTIVE items:** User-approved profile data (the source of truth)
- **Latest DRAFT per item:** Most recent pending suggestion (if any exists)

This filtering ensures agents:
- Work with clean, unambiguous data
- Know what's pending user review
- Avoid recreating drafts that already exist

**Status Field Interpretation:**
- \`ACTIVE\`: User-approved, part of official profile
- \`DRAFT\`: Pending user review, awaiting approval

**Agent Guidelines:**
- When you see an item with \`status: "ACTIVE"\`, treat it as the user's approved data
- When you see an item with \`status: "DRAFT"\`, acknowledge it's pending review
  - If you need to modify a pending draft, create a new draft (it will replace the old one)
- If you need to suggest changes to an ACTIVE item, create a new draft version
- Creating a new draft for an item that already has a draft will **replace** the old draft
  - The old draft is deleted automatically (One Draft Rule)
  - This is intentional - users should only review one suggestion at a time per item
- Use the \`canonical_id\` to identify which item you're working with across versions
`;
