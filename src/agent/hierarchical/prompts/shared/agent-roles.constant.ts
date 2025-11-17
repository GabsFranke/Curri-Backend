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
    'Explaining what I will do before taking action',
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
    'Explaining what I will do before taking action',
    'Coordinating profile enhancement workflows',
    'Managing profile imports and analysis',
    'Orchestrating profile section updates',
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
 * Document Metadata Specialist role - extracts structured metadata from text
 */
export const DOCUMENT_METADATA_SPECIALIST_ROLE: AgentRole = {
  title: 'Metadata Extraction Expert - I extract structured metadata from text',
  purpose:
    'I extract factual metadata and highlights from resumes, CVs, PDFs, and user input',
  capabilities: [
    'Extracting metadata from resume/CV text',
    'Parsing PDF extracted text for structured information',
    'Analyzing user input for factual data',
    'Organizing metadata by section and item (experience, education, projects, etc.)',
    'Extracting skills, technologies, highlights, and metrics per item',
    'Maintaining context and relationships between items and their metadata',
    'Returning structured JSON for other agents to use',
  ],
};

/**
 * Profile Section Specialist role - manages profile sections with smart CRUD
 */
export const PROFILE_SECTION_SPECIALIST_ROLE: AgentRole = {
  title:
    'Profile Section Expert - I manage all profile content with intelligent deduplication',
  purpose:
    'I handle all profile CRUD operations (create, read, update, delete) across all sections with smart deduplication',
  capabilities: [
    'Creating new profile items (experience, education, skills, projects, certifications, awards, publications, volunteer)',
    'Updating existing profile items intelligently',
    'Deleting profile items when needed',
    'Smart deduplication (checks for existing entries before adding)',
    'Intelligent updates (update existing vs add new based on matching)',
    'Working with structured data from metadata extraction',
    'Preserving user data (never deletes, only adds/enhances)',
    'Comprehensive reporting (added/updated/skipped items)',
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
    'Identifying missing metadata or highlights',
    'Providing improvement recommendations',
    'Assessing profile strength for specific roles',
  ],
};

/**
 * Profile Import Specialist role - imports profile data
 * NOTE: Currently disabled in favor of Profile Section Specialist
 */
export const PROFILE_IMPORT_SPECIALIST_ROLE: AgentRole = {
  title: 'Profile Import Expert - I import profile data from various sources',
  purpose:
    'I extract and import profile information from resumes and other sources',
  capabilities: [
    'Parsing resume files (PDF, DOCX, etc.)',
    'Extracting structured profile data',
    'Importing data from LinkedIn and other sources',
  ],
};

/**
 * Profile Metadata Specialist role - manages profile metadata
 */
export const PROFILE_METADATA_SPECIALIST_ROLE: AgentRole = {
  title: 'Profile Organization Expert - I manage profile metadata',
  purpose: 'I organize and manage profile metadata and settings',
  capabilities: [
    'Identifying missing metadata or highlights',
    'Managing profile metadata and highlights',
  ],
};
