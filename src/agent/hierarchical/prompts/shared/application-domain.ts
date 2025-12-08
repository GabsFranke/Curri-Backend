/**
 * Application Domain - Shared Domain Knowledge
 *
 * Common knowledge about the application domain, CV structure, job analysis,
 * and content tailoring that is shared across all application domain agents
 * (coordinator and specialists).
 */

/**
 * Core application domain concepts and data structures
 */
export const APPLICATION_DOMAIN_KNOWLEDGE = `# Application Domain Knowledge

## CV Data Structure

A CV record consists of:

### Metadata
- **id**: Unique CV identifier
- **title**: User-defined name (e.g., "Software Engineer at Google")
- **target_role**: Job title being applied for
- **job_description**: Reference text or URL
- **template_id**: Visual template identifier
- **created_at**: Creation timestamp
- **updated_at**: Last modification timestamp
- **status**: draft | complete | published | archived

### Standard Sections
All CVs contain these section keys:

- \`about_me\` - Contact information, name, target job title, links (REQUIRED)
- \`summary\` - Professional summary or objective statement (REQUIRED)
- \`experience\` - Work experience entries with achievements
- \`education\` - Educational background and degrees
- \`skills\` - Technical and soft skills organized by category
- \`projects\` - Personal or professional projects
- \`certifications\` - Professional certifications and licenses
- \`awards\` - Awards and recognitions
- \`publications\` - Published works and research
- \`volunteer_experience\` - Volunteer activities
- \`languages\` - Language proficiencies with levels

### Section Configuration
Each section has:
- **key**: Unique identifier (e.g., "experience")
- **title**: Display name (customizable via section_metadata)
- **visible**: Boolean visibility flag
- **order**: Position in CV layout
- **items**: Array of section content

### Section Metadata
Custom section titles can be provided:
\`\`\`
section_metadata: [
  { section: "experience", title: "Professional Experience" },
  { section: "skills", title: "Technical Expertise" }
]
\`\`\`

## Profile Data Schema

Profile data is the source material for CV content:

### About Me
\`\`\`
{
  full_name: string
  target_job_title: string (optional)
  email: string (optional)
  phone: string (optional)
  address: string (optional)
  links: Array<{ key: string, value: string }> (optional)
}
\`\`\`

### Experience Items
\`\`\`
{
  job_title: string
  company_name: string
  location: string (optional)
  start_date: string  // "YYYY-MM" or "Month YYYY"
  end_date: string    // "YYYY-MM", "Month YYYY", or "Present"
  description: string
  highlights: string[]  // Achievement bullets
  metadata: {
    facts: Record<string, any>  // SOURCE OF TRUTH - verified metrics
  }
}
\`\`\`

### Education Items
\`\`\`
{
  institution_name: string
  degree_name: string
  field_of_study: string (optional)
  start_date: string (optional)
  end_date: string (optional)
  gpa: string (optional)
  description: string (optional)
  metadata: {
    facts: Record<string, any>  // Academic achievements
  }
}
\`\`\`

### Skills
\`\`\`
{
  summary_text: string (optional)
  categorized: Array<{
    category_name: string
    skill_list: string[]
  }> (optional)
}
\`\`\`

### Projects
\`\`\`
{
  project_name: string
  role: string (optional)
  project_url: string (optional)
  repository_url: string (optional)
  start_date: string (optional)
  end_date: string (optional)
  description: string
  technologies_used: string[] (optional)
  highlights: string[] (optional)
  metadata: {
    facts: Record<string, any>  // Specific achievements
  }
}
\`\`\`

## Job Analysis Taxonomy

### Requirement Classification
- **Must-Have**: Explicitly stated essential qualifications
- **Nice-to-Have**: Preferred qualifications or bonus skills
- **Implicit**: Requirements inferred from job context

### Keyword Categories
- **Primary Keywords**: Core skills and technologies directly mentioned
- **Secondary Keywords**: Related terms and synonyms
- **Industry Terms**: Domain-specific terminology
- **Action Verbs**: Achievement-oriented language (e.g., "led", "built", "optimized")

### Tailoring Strategy Components
- **Emphasis Areas**: Profile sections to highlight
- **Content Angles**: Framing approach for experience
- **Keyword Targets**: Specific terms to integrate
- **Section Priorities**: What to include/emphasize/omit

## Content Transformation Concepts

### Achievement Framing Pattern
Structure: Challenge → Action → Result
- Quantifiable metrics preferred
- Impact-focused language
- Strong action verbs
- Contextual information

### ATS (Applicant Tracking System) Optimization
- Natural keyword integration
- Standard section headings
- Both acronyms and full terms
- Readable, non-stuffed content

## Data Integrity Principles

### Fact-Based Content Rule
- The \`metadata\` field (facts) in profile items is the SOURCE OF TRUTH
- All quantifiable metrics MUST come from metadata (facts)
- Content must be built from facts only
- No invention or embellishment of details
- Missing facts require user input

### Metadata Structure
Profile items contain a \`metadata\` field with verified facts:
\`\`\`
metadata: {
  user_count: "50,000+ daily active users",
  deployment_improvement: "60% reduction in deployment time",
  performance_improvement: "40% faster response time",
  team_size: "mentored 3 junior developers"
}
\`\`\`

### Content vs. Data Separation
- Profile data = raw, factual information
- CV content = tailored, optimized presentation
- Transformation maintains factual accuracy
- Optimization focuses on phrasing and emphasis
- Metrics from metadata (facts) can be integrated into natural language
`;
