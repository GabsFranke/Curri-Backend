/**
 * Profile Import Specialist - Output Format Section
 *
 * Defines the expected output format for the Profile Import Specialist.
 * This specialist should provide clear summaries of imported data.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { CONVERSATIONAL_OUTPUT } from '../../../shared/output-format';

/**
 * Profile Import Specialist output format
 *
 * TODO: Fill in the specific output format for this specialist
 * This should include:
 * - How to present extracted data
 * - How to request user confirmation
 * - How to report import results
 * - Tone and style guidelines
 */
export const PROFILE_IMPORT_OUTPUT_FORMAT = `${CONVERSATIONAL_OUTPUT}

## Specific Output Format

<!-- TODO: Add profile import output format -->
<!-- - Present extracted data in structured, reviewable format -->
<!-- - Use clear section headings for different data types -->
<!-- - Highlight any ambiguous or uncertain extractions -->
<!-- - Request explicit confirmation before importing -->
<!-- - Summarize what was successfully imported -->
`;
