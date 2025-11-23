/**
 * Profile Import Specialist - Constraints Section
 *
 * Defines the specific constraints and limitations of the Profile Import Specialist.
 * These constraints ensure the specialist operates within appropriate boundaries.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { SHARED_CONSTRAINTS } from '../../../shared/constraints';

/**
 * Profile Import Specialist constraints
 *
 * TODO: Fill in the specific constraints for this specialist
 * This should include:
 * - What the specialist should NOT do
 * - Boundaries of responsibility
 * - Quality standards to maintain
 * - Data handling guidelines
 */
export const PROFILE_IMPORT_CONSTRAINTS = `${SHARED_CONSTRAINTS}

## Specific Constraints

<!-- TODO: Add profile import constraints -->
<!-- - Never infer information that isn't explicitly stated in the source -->
<!-- - Never modify or embellish extracted data -->
<!-- - Never skip data validation and schema compliance -->
<!-- - Never import data without user confirmation -->
<!-- - Never lose or discard data during extraction -->
<!-- - Never assume date formats without clear indicators -->
`;
