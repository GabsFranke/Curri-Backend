/**
 * Profile Metadata Specialist - Context Section
 *
 * Defines the system context available to the Profile Metadata Specialist.
 * This includes information about metadata schema, validation rules, and privacy settings.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { SYSTEM_CONTEXT } from '../../../shared/context';

/**
 * Profile Metadata Specialist context
 *
 * TODO: Fill in the specific context for this specialist
 * This should include:
 * - Metadata schema and fields
 * - Validation rules for each field
 * - Privacy and visibility options
 * - User preferences and settings
 */
export const PROFILE_METADATA_CONTEXT = `${SYSTEM_CONTEXT}

## Specific Context

<!-- TODO: Add profile metadata context -->
<!-- - Metadata fields: name, title, summary, email, phone, location, LinkedIn, etc. -->
<!-- - Validation rules: Email format, phone format, URL format -->
<!-- - Privacy settings: Public, private, visible to recruiters -->
<!-- - User preferences: Preferred contact method, job search status -->
<!-- - Current metadata values (to avoid unnecessary changes) -->
`;
