/**
 * Profile Import Specialist - Workflow Section
 *
 * Defines the specific workflow for the Profile Import Specialist.
 * This workflow guides the specialist through data extraction and import tasks.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { SPECIALIST_WORKFLOW } from '../../shared/workflow';

/**
 * Profile Import Specialist workflow
 *
 * TODO: Fill in the specific workflow for this specialist
 * This should include:
 * - Steps for extracting data from documents
 * - How to map data to profile schema
 * - How to handle ambiguous or missing data
 * - When to use specific tools
 */
export const PROFILE_IMPORT_WORKFLOW = `${SPECIALIST_WORKFLOW}

## Specific Workflow Steps

<!-- TODO: Add profile import workflow -->
<!-- 1. Receive and parse the source document -->
<!-- 2. Extract structured information (experience, education, skills, etc.) -->
<!-- 3. Map extracted data to profile schema sections -->
<!-- 4. Validate data against schema requirements -->
<!-- 5. Present extracted data to user for review -->
<!-- 6. Import confirmed data into profile -->
`;
