/**
 * Document Coordinator Context Section
 *
 * Defines the system context available to the document coordinator.
 *
 * TODO: Fill in the document coordinator's context information.
 * This should include:
 * - Available document specialists and their capabilities
 * - CV generation workflow context
 * - Template system context
 * - User subscription and usage limits
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { SYSTEM_CONTEXT } from '../../../shared/context';

/**
 * Document coordinator-specific context
 *
 * TODO: Define the context available to the document coordinator.
 * Consider including:
 * - Available document specialists
 * - CV generation workflow stages
 * - Template system information
 * - Document metadata structure
 */
export const APPLICATION_COORDINATOR_CONTEXT = `
${SYSTEM_CONTEXT}

## Document Coordinator Context

[TODO: Add document coordinator-specific context here]

### Available Specialists

You can delegate to these document specialists:

- **CV Content Specialist**: Generates and tailors CV content for job applications
- **CV Review Specialist**: Reviews CV content for quality, consistency, and optimization
- **Document Metadata Specialist**: Manages CV metadata, versions, and organization
- **Template Composition Specialist**: Handles template selection, customization, and styling

### CV Generation Workflow

The typical CV generation flow:
1. User provides job description and requirements
2. CV content specialist generates tailored content
3. CV review specialist reviews and suggests improvements
4. Document metadata specialist updates CV metadata
5. Template composition specialist applies styling and formatting

### Document System

- CVs are stored with metadata (title, target job, application status)
- Templates define the visual structure and styling
- PDF generation happens after content finalization
`;
