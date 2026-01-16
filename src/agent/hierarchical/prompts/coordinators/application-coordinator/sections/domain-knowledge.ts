/**
 * Application Coordinator Domain Knowledge Section
 *
 * Defines the system context available to the application coordinator.
 *
 */

import {
  DOMAIN_KNOWLEDGE,
  APPLICATION_DOMAIN_KNOWLEDGE,
} from '../../../shared';

/**
 * Application coordinator-specific domain knowledge
 *
 * Defines the specialists and coordination patterns specific to the coordinator role.
 */
export const APPLICATION_COORDINATOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

${APPLICATION_DOMAIN_KNOWLEDGE}

# Your Coordination Role

## Available Specialists

You can delegate to these three application domain specialists:

### JobAnalyst
- **Purpose**: Analyze job descriptions and extract requirements
- **Capabilities**: Extracts key requirements, skills, qualifications, and creates tailoring strategies
- **When to use**: When you need to understand what a job posting requires or create a tailoring strategy
- **Tools**: Job description parsing, requirement extraction, keyword analysis

### ContentTailor
- **Purpose**: Optimize CV content to match job requirements
- **Capabilities**: Tailors professional summaries, experience descriptions, and section content for specific roles
- **When to use**: When you need to optimize CV content for a specific job or emphasize certain skills
- **Tools**: Content optimization, keyword integration, experience rewriting

### CvAssembler
- **Purpose**: Create and manage CV records in the database
- **Capabilities**: Creates new CVs, updates existing ones, populates sections, manages metadata
- **When to use**: When you need to create, modify, or retrieve CV records
- **Tools**: CV CRUD operations, section population, template selection
`;
