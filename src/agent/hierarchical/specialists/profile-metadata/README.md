# Profile Metadata Specialist

## Overview

The Profile Metadata Specialist is a **shared specialist** that extracts structured metadata (facts) from any text input. It uses LLM with structured output (Zod schemas) to ensure consistent, well-formatted metadata extraction.

## Purpose

This specialist is designed to be used by multiple other specialists for consistent metadata extraction:
- **ProfileImportSpecialist**: Extract metadata from uploaded resumes
- **ProfileSectionSpecialist**: Extract metadata from user input when building profile sections
- **CVContentSpecialist**: Extract metadata from job descriptions for CV tailoring

## Key Characteristics

- **Shared Specialist**: Can be invoked by multiple parent specialists
- **No Tools**: Uses LLM with structured output only (no database operations)
- **Lightweight**: Fast and focused on extraction only
- **Consistent**: Uses Zod schemas for validation and consistency
- **Comprehensive**: Extracts 10+ metadata types

## Metadata Types Extracted

1. **Skills**: Technical skills, soft skills, languages, tools, frameworks
2. **Technologies**: Programming languages, frameworks, libraries, tools, platforms, databases
3. **Companies**: Company names, industries, locations
4. **Roles**: Job titles, seniority levels
5. **Dates**: Date ranges, durations
6. **Locations**: Cities, states, countries, remote indicators
7. **Metrics**: Quantifiable achievements and metrics
8. **Certifications**: Certification names, issuers, dates, credential IDs
9. **Education**: Degrees, fields, institutions, graduation dates, GPA, honors
10. **Achievements**: Key achievements with impact and metrics

## Usage Pattern

### From ProfileImportSpecialist

```typescript
const metadata = await profileMetadataSpecialist.invoke({
  text: resumeText,
  context: { source: 'resume_import' }
});
```

### From ProfileSectionSpecialist

```typescript
const metadata = await profileMetadataSpecialist.invoke({
  text: userDescription,
  context: { source: 'user_input', section: 'experience' }
});
```

### From CVContentSpecialist

```typescript
const metadata = await profileMetadataSpecialist.invoke({
  text: jobDescription,
  context: { source: 'job_description' }
});
```

## Structured Output

The specialist returns structured metadata using Zod schemas:

```typescript
{
  skills: [
    { name: 'Python', category: 'technical', proficiency: 'advanced' },
    { name: 'Leadership', category: 'soft' }
  ],
  technologies: [
    { name: 'React', category: 'framework' },
    { name: 'PostgreSQL', category: 'database' }
  ],
  companies: [
    { name: 'Google', industry: 'Technology', location: 'Mountain View, CA' }
  ],
  roles: [
    { title: 'Senior Software Engineer', level: 'senior' }
  ],
  dates: [
    { startDate: '2020-01', endDate: '2023-06', duration: '3 years 5 months' }
  ],
  locations: [
    { city: 'San Francisco', state: 'CA', country: 'USA', remote: false }
  ],
  metrics: [
    { value: '50%', description: 'Increased revenue', context: 'Q1 2023' }
  ],
  certifications: [
    { name: 'AWS Certified Solutions Architect', issuer: 'Amazon', date: '2022-03' }
  ],
  education: [
    { degree: 'Bachelor of Science', field: 'Computer Science', institution: 'MIT', graduationDate: '2018-05' }
  ],
  achievements: [
    { description: 'Led team to deliver project ahead of schedule', impact: 'Saved $500K', metrics: [...] }
  ]
}
```

## Implementation Details

### Service: `ProfileMetadataSpecialistService`

- **Location**: `profile-metadata-specialist.service.ts`
- **Dependencies**: LlmProxyService, LoggerService
- **Graph Type**: Simple linear graph (START → agent → END)
- **Tools**: None (uses structured output)
- **Model**: Quality model for accurate extraction

### Key Methods

- `createGraph(authUserId, sessionId, modelGroup?, provider?)`: Creates the specialist graph

### System Prompt

The specialist uses a comprehensive system prompt that:
- Defines extraction rules for each metadata type
- Provides categorization guidelines
- Ensures consistency across extractions
- Prevents hallucination (only extract what's present)
- Handles context awareness (resume vs job description vs user input)

## Testing

Unit tests should cover:
- Metadata extraction from resume text
- Metadata extraction from job descriptions
- Metadata extraction from user input
- All metadata types (skills, technologies, companies, roles, dates, metrics, certifications, education)
- Structured output validation
- Context-aware extraction

## Integration

This specialist is integrated into:
- ProfileImportSpecialist (for resume parsing)
- ProfileSectionSpecialist (for user input processing)
- CVContentSpecialist (for job description analysis)

## Benefits

1. **Consistency**: Single source of truth for metadata extraction
2. **Reusability**: Used by multiple specialists
3. **Maintainability**: Changes to extraction logic in one place
4. **Quality**: Structured output ensures data quality
5. **Performance**: Lightweight and fast (no database operations)

## Future Enhancements

- Add support for more metadata types (awards, publications, volunteer work)
- Implement confidence scores for extracted metadata
- Add support for multiple languages
- Implement caching for frequently extracted metadata
