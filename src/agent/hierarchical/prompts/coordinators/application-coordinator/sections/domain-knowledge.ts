/**
 * Application Coordinator Domain Knowledge Section
 *
 * Defines the system context available to the application coordinator.
 *
 */

import { DOMAIN_KNOWLEDGE } from '../../../shared/domain-knowledge';

/**
 * Application coordinator-specific domain knowledge
 *
 * Defines the specialists, CV structure, and application concepts
 * available to the coordinator.
 */
export const APPLICATION_COORDINATOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

# Your Domain Knowledge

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

## CV Structure

A CV consists of these components:
- **Metadata**: Title, target role, job description reference
- **Template**: Visual design and layout
- **Sections**: Professional summary, experience, education, skills, projects, etc.
- **Tailored Content**: Optimized descriptions and emphasis based on job requirements
`;
