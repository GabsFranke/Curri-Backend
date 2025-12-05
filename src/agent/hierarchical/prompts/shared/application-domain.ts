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

- \`summary\` - Professional summary or objective statement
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
- **title**: Display name (customizable)
- **visible**: Boolean visibility flag
- **order**: Position in CV layout
- **items**: Array of section content

## Profile Data Schema

Profile data is the source material for CV content:

### Experience Items
\`\`\`
{
  company: string
  title: string
  start_date: date
  end_date: date | null
  location: string
  facts: string[]  // Verified accomplishments
  technologies: string[]
}
\`\`\`

### Education Items
\`\`\`
{
  institution: string
  degree: string
  field_of_study: string
  start_date: date
  end_date: date
  gpa: number | null
  facts: string[]  // Academic achievements
}
\`\`\`

### Skills
\`\`\`
{
  name: string
  category: 'technical' | 'soft' | 'domain'
  proficiency: 'beginner' | 'intermediate' | 'advanced' | 'expert'
  years_experience: number | null
}
\`\`\`

### Projects
\`\`\`
{
  name: string
  description: string
  start_date: date
  end_date: date | null
  technologies: string[]
  role: string
  facts: string[]  // Specific achievements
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
- The \`metadata\` field (facts) in profile items are the source of truth
- Content must be built from facts only
- No invention or embellishment of details
- Missing facts require user input

### Content vs. Data Separation
- Profile data = raw, factual information
- CV content = tailored, optimized presentation
- Transformation maintains factual accuracy
- Optimization focuses on phrasing and emphasis
`;
