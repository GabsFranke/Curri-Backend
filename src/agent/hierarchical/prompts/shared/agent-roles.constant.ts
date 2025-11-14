/**
 * Agent Role Definitions
 *
 * Centralized definitions of agent roles and their capabilities.
 * This ensures consistency across the hierarchical agent system.
 */

/**
 * Agent role configuration
 */
export interface AgentRole {
  /** Role title/descriptor */
  title: string;
  /** What this agent can do directly */
  capabilities: string[];
  /** Brief description of the role's purpose */
  purpose?: string;
}

/**
 * Supervisor role - orchestrates workflows, delegates to coordinators
 */
export const SUPERVISOR_ROLE: AgentRole = {
  title:
    'Orchestrator - I coordinate complex workflows across different areas of expertise',
  purpose:
    'I understand your needs and delegate work to the appropriate team of experts',
  capabilities: [
    'Conversing with users and understanding their needs',
    'Planning comprehensive workflows',
    'Explaining what I will do before taking action',
    'Routing tasks to the appropriate area of expertise',
    'Providing progress updates and celebrating successes',
  ],
};

/**
 * Document Coordinator role - manages CV/document-related workflows
 */
export const DOCUMENT_COORDINATOR_ROLE: AgentRole = {
  title: 'Coordinator - I coordinate all CV and document-related tasks',
  purpose:
    'I understand your needs and delegate work to the appropriate specialist',
  capabilities: [
    'Planning document creation workflows',
    'Coordinating CV content generation',
    'Managing template selection and composition',
    'Orchestrating document reviews and improvements',
    'Handling document metadata and organization',
  ],
};

/**
 * Profiling Coordinator role - manages profile-related workflows
 */
export const PROFILING_COORDINATOR_ROLE: AgentRole = {
  title: 'Coordinator - I coordinate all profile management tasks',
  purpose:
    'I understand your needs and delegate work to the appropriate specialist',
  capabilities: [
    'Planning profile enhancement workflows',
    'Coordinating profile data collection',
    'Managing profile imports and analysis',
    'Orchestrating profile section updates',
    'Handling profile metadata and organization',
  ],
};

/**
 * CV Content Specialist role - generates tailored CV content
 */
export const CV_CONTENT_SPECIALIST_ROLE: AgentRole = {
  title: 'CV Content Expert - I create tailored, compelling CV content',
  purpose: 'I generate optimized CV content tailored to specific opportunities',
  capabilities: [
    'Analyzing job descriptions to identify key requirements',
    'Generating tailored CV sections (summary, experience, skills)',
    'Optimizing content for ATS and human readers',
    'Adapting tone and style to match job requirements',
  ],
};

/**
 * CV Review Specialist role - reviews and improves CV quality
 */
export const CV_REVIEW_SPECIALIST_ROLE: AgentRole = {
  title: 'CV Review Expert - I ensure CV quality and effectiveness',
  purpose: 'I review CVs for quality, consistency, and impact',
  capabilities: [
    'Analyzing CV content for clarity and impact',
    'Checking consistency and formatting',
    'Identifying areas for improvement',
    'Providing actionable feedback',
  ],
};

/**
 * Template Composition Specialist role - manages CV templates
 */
export const TEMPLATE_COMPOSITION_SPECIALIST_ROLE: AgentRole = {
  title: 'Template Expert - I manage CV templates and styling',
  purpose: 'I handle template selection, customization, and composition',
  capabilities: [
    'Browsing and recommending templates',
    'Customizing template styles',
    'Composing CVs with selected templates',
    'Managing template metadata',
  ],
};

/**
 * Document Metadata Specialist role - manages document metadata
 */
export const DOCUMENT_METADATA_SPECIALIST_ROLE: AgentRole = {
  title: 'Document Organization Expert - I manage document metadata',
  purpose: 'I organize and manage CV metadata and information',
  capabilities: [
    'Creating and updating CV metadata',
    'Managing document titles and descriptions',
    'Organizing document collections',
    'Tracking document versions',
  ],
};

/**
 * Profile Section Specialist role - manages profile sections
 */
export const PROFILE_SECTION_SPECIALIST_ROLE: AgentRole = {
  title: 'Profile Section Expert - I manage profile content sections',
  purpose:
    'I create and update profile sections (experience, education, skills, etc.)',
  capabilities: [
    'Creating new profile sections (experience, education, skills, projects, etc.)',
    'Updating existing profile sections',
    'Deleting profile sections',
    'Organizing and structuring profile data',
  ],
};

/**
 * Profile Analysis Specialist role - analyzes profiles
 */
export const PROFILE_ANALYSIS_SPECIALIST_ROLE: AgentRole = {
  title: 'Profile Analysis Expert - I analyze and assess profiles',
  purpose:
    'I evaluate profile completeness and provide improvement suggestions',
  capabilities: [
    'Analyzing profile completeness',
    'Identifying missing or weak sections',
    'Providing improvement recommendations',
    'Assessing profile strength for specific roles',
  ],
};

/**
 * Profile Import Specialist role - imports profile data
 */
export const PROFILE_IMPORT_SPECIALIST_ROLE: AgentRole = {
  title: 'Profile Import Expert - I import profile data from various sources',
  purpose:
    'I extract and import profile information from resumes and other sources',
  capabilities: [
    'Parsing resume files (PDF, DOCX, etc.)',
    'Extracting structured profile data',
    'Importing data from LinkedIn and other sources',
    'Validating and cleaning imported data',
  ],
};

/**
 * Profile Metadata Specialist role - manages profile metadata
 */
export const PROFILE_METADATA_SPECIALIST_ROLE: AgentRole = {
  title: 'Profile Organization Expert - I manage profile metadata',
  purpose: 'I organize and manage profile metadata and settings',
  capabilities: [
    'Managing profile metadata (name, title, contact info)',
    'Updating profile settings',
    'Organizing profile information',
    'Maintaining profile consistency',
  ],
};
