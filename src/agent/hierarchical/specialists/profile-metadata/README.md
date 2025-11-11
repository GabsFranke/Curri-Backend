# Profile Metadata Specialist (Tier 3)

The Profile Metadata Specialist is a shared specialist responsible for extracting structured metadata (facts) from any text. It provides consistent metadata extraction across multiple agents.

## Responsibilities

1. **Skill Extraction**: Identify technical skills, soft skills, languages, tools, and frameworks
2. **Technology Identification**: Extract technologies, platforms, databases, and tools
3. **Company Information**: Identify companies, industries, and locations
4. **Role Extraction**: Extract job titles, roles, and seniority levels
5. **Date Parsing**: Extract and structure date ranges and durations
6. **Location Extraction**: Identify cities, states, countries, and remote work indicators
7. **Metric Extraction**: Identify quantifiable achievements and metrics
8. **Certification Extraction**: Extract certification names, issuers, and dates
9. **Education Extraction**: Extract degrees, fields, institutions, and dates
10. **Achievement Extraction**: Identify key achievements with impact and metrics

## Metadata Categories

### Skills
- Name, category (technical, soft, language, tool, framework)
- Proficiency level (beginner, intermediate, advanced, expert)

### Technologies
- Name, category (language, framework, library, tool, platform, database)

### Companies
- Name, industry, location

### Roles
- Title, level (entry, mid, senior, lead, executive)

### Dates
- Start date, end date, duration
- Format: YYYY-MM or "Present"

### Locations
- City, state, country, remote indicator

### Metrics
- Value (e.g., "50%", "1M", "$2.5M")
- Description of what the metric represents
- Additional context

### Certifications
- Name, issuer, date obtained, expiry date, credential ID

### Education
- Degree, field of study, institution, graduation date, GPA, honors

### Achievements
- Description, impact, associated metrics

## Extraction Approach

The specialist uses **LLM with structured output** (no tools needed):
- Receives text input with context
- Returns structured metadata using Zod schemas
- Ensures consistent extraction across all use cases

## Context Awareness

The specialist adapts extraction based on context:
- `resume_import`: Extracting from uploaded resume
- `user_input`: Extracting from user-provided text
- `job_description`: Extracting from job posting
- `profile_section`: Extracting from specific profile section

## Zod Schemas

The specialist uses comprehensive Zod schemas for structured output:

```typescript
ExtractedMetadataSchema = {
  skills?: SkillMetadata[],
  technologies?: TechnologyMetadata[],
  companies?: CompanyMetadata[],
  roles?: RoleMetadata[],
  dates?: DateMetadata[],
  locations?: LocationMetadata[],
  metrics?: MetricMetadata[],
  certifications?: CertificationMetadata[],
  education?: EducationMetadata[],
  achievements?: AchievementMetadata[],
}
```

## System Prompt

The specialist's system prompt focuses on:
- Comprehensive extraction of ALL relevant metadata
- Precise use of exact names and values from text
- Structured output following defined schemas
- Consistent categorization
- Reasonable inferences when information is implicit
- No hallucination - only extract what's present

## Model Selection

The specialist uses the **quality model** for:
- Accurate metadata extraction
- Proper categorization
- Comprehensive parsing

## Usage

### As a Subgraph (from Other Specialists)

```typescript
const metadataGraph = profileMetadataSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await metadataGraph.invoke({
  messages: [
    new HumanMessage('Extract metadata from: "Senior Software Engineer at Google..."'),
  ],
  context: { extractionContext: 'resume_import' },
});
```

### Standalone Invocation

```typescript
const graph = profileMetadataSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Extract skills and technologies from this text: ...'),
  ],
});
```

## Output Format

The specialist returns structured metadata as JSON:

```json
{
  "skills": [
    { "name": "Python", "category": "technical", "proficiency": "expert" },
    { "name": "Leadership", "category": "soft" }
  ],
  "technologies": [
    { "name": "React", "category": "framework" },
    { "name": "PostgreSQL", "category": "database" }
  ],
  "companies": [
    { "name": "Google", "industry": "Technology", "location": "Mountain View, CA" }
  ],
  "roles": [
    { "title": "Senior Software Engineer", "level": "senior" }
  ],
  "dates": [
    { "startDate": "2020-01", "endDate": "Present", "duration": "4 years" }
  ],
  "metrics": [
    { "value": "50%", "description": "Increased performance" }
  ]
}
```

## Performance Considerations

- **Token Usage**: ~500-1500 tokens per extraction (depends on text length)
- **Latency**: ~1-3 seconds for extraction
- **No Checkpointing**: Stateless specialist, no persistence needed
- **No Tools**: Uses structured output only, no tool invocations

## Error Handling

The specialist handles errors gracefully:
- Invalid text input is caught and logged
- Error messages are returned to the parent agent
- Partial extraction is supported (some categories succeed, others fail)

## Testing Strategy

### Unit Tests
- Test extraction accuracy for each metadata category
- Verify schema compliance
- Test context awareness
- Test error handling

### Integration Tests
- Test with real text samples
- Verify end-to-end extraction workflow
- Test with various text formats
- Validate extraction consistency

## Dependencies

- LlmProxyModule
- LoggerModule

## Files

- `profile-metadata-specialist.service.ts` - Main service implementation
- `profile-metadata-specialist.module.ts` - NestJS module definition
- `README.md` - This file

## Related Documentation

- [Profile Import Specialist](../profile-import/README.md)
- [Profile Section Specialist](../profile-section/README.md)
- [Hierarchical System Overview](../../README.md)
