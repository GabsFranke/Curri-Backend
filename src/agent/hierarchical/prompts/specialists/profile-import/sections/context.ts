/**
 * Profile Import Specialist - Context Section
 *
 * Defines the system context available to the Profile Import Specialist.
 * This includes information about profile schema, supported formats, and parsing tools.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { SYSTEM_CONTEXT } from '../../../shared/context';

/**
 * Profile Import Specialist context
 *
 * TODO: Fill in the specific context for this specialist
 * This should include:
 * - Profile schema structure
 * - Supported document formats
 * - Parsing tools and libraries available
 * - Data validation requirements
 */
export const PROFILE_IMPORT_CONTEXT = `${SYSTEM_CONTEXT}

## Specific Context

<!-- TODO: Add profile import context -->
<!-- - Profile schema: experience, education, skills, projects, certifications, etc. -->
<!-- - Supported formats: PDF, DOCX, plain text, LinkedIn export -->
<!-- - Parsing tools: Document extraction, OCR (if needed) -->
<!-- - Validation rules: Required fields, date formats, data types -->
<!-- - User's existing profile data (to avoid duplicates) -->
`;
