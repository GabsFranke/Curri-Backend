/**
 * Document Metadata Specialist - Constraints Section
 *
 * Defines the specific constraints and limitations of the Document Metadata Specialist.
 * These constraints ensure the specialist operates within appropriate boundaries.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { SHARED_CONSTRAINTS } from '../../../shared/constraints';

/**
 * Document Metadata Specialist constraints
 *
 * TODO: Fill in the specific constraints for this specialist
 * This should include:
 * - What the specialist should NOT do
 * - Boundaries of responsibility
 * - Metadata standards to maintain
 * - Data integrity guidelines
 */
export const DOCUMENT_METADATA_CONSTRAINTS = `${SHARED_CONSTRAINTS}

## Specific Constraints

<!-- TODO: Add document metadata constraints -->
<!-- - Never modify CV content (only metadata) -->
<!-- - Never create metadata without document context -->
<!-- - Never use generic or meaningless titles -->
<!-- - Never exceed metadata field length limits -->
<!-- - Never lose existing metadata when updating -->
<!-- - Never create duplicate or conflicting metadata -->
`;
