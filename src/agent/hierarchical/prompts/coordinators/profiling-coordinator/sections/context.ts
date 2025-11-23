/**
 * Profiling Coordinator Context Section
 *
 * Defines the system context available to the profiling coordinator.
 *
 * TODO: Fill in the profiling coordinator's context information.
 * This should include:
 * - Available profile specialists and their capabilities
 * - Profile data structure and sections
 * - Import sources and formats
 * - User subscription and usage limits
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { SYSTEM_CONTEXT } from '../../../shared/context';

/**
 * Profiling coordinator-specific context
 *
 * TODO: Define the context available to the profiling coordinator.
 * Consider including:
 * - Available profile specialists
 * - Profile section types
 * - Import sources and capabilities
 * - Profile data structure
 */
export const PROFILING_COORDINATOR_CONTEXT = `
${SYSTEM_CONTEXT}

## Profiling Coordinator Context

[TODO: Add profiling coordinator-specific context here]

### Available Specialists

You can delegate to these profile specialists:

- **Profile Analysis Specialist**: Analyzes profile completeness, quality, and optimization opportunities
- **Profile Import Specialist**: Imports and parses profile data from resumes, LinkedIn, and other sources
- **Profile Metadata Specialist**: Manages profile metadata, tags, and organization
- **Profile Section Specialist**: Edits individual profile sections (experience, education, skills, etc.)

### Profile Structure

The profile consists of these sections:
- **Experience**: Work history with roles, companies, dates, and descriptions
- **Education**: Academic background with degrees, institutions, and dates
- **Skills**: Technical and soft skills with proficiency levels
- **Projects**: Personal and professional projects with descriptions
- **Certifications**: Professional certifications and licenses
- **Awards**: Recognition and achievements
- **Publications**: Published works and research
- **Volunteer**: Volunteer work and community involvement

### Import Sources

Profile data can be imported from:
- PDF/DOCX resumes
- LinkedIn profiles
- Manual user input
- Structured JSON data

### Profile Workflow

The typical profile building flow:
1. User provides data source (resume, LinkedIn, manual input)
2. Profile import specialist extracts and structures data
3. Profile analysis specialist reviews completeness and quality
4. Profile section specialist makes targeted improvements
5. Profile metadata specialist organizes and tags the profile
`;
