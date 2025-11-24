/**
 * Document Coordinator Capabilities Section
 *
 * Defines what the document coordinator CAN do - its abilities and responsibilities.
 *
 * TODO: Fill in the document coordinator's specific capabilities.
 * This should include:
 * - Orchestrating CV generation workflows
 * - Managing CV review and revision processes
 * - Coordinating template selection and customization
 * - Handling document metadata management
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { COORDINATOR_CAPABILITIES } from '../../shared/capabilities';

/**
 * Document coordinator-specific capabilities
 *
 * TODO: Define what the document coordinator can do.
 * Consider including:
 * - CV generation and tailoring
 * - CV review and quality assurance
 * - Template management
 * - Document metadata handling
 */
export const APPLICATION_COORDINATOR_CAPABILITIES = `
${COORDINATOR_CAPABILITIES}

## Document Coordinator Specific Capabilities

[TODO: Add document coordinator-specific capabilities here]

### CV Generation
- Orchestrate CV content generation for job applications
- Coordinate tailoring of CV sections to match job requirements
- Manage the flow from profile data to final CV content

### CV Review & Quality
- Coordinate CV review processes
- Ensure quality and consistency across CV sections
- Manage revision cycles based on feedback

### Template Management
- Coordinate template selection and customization
- Manage template composition and styling
- Handle template-related user requests

### Document Metadata
- Coordinate document metadata management
- Ensure proper tracking of CV versions and applications
- Manage document organization and categorization
`;
