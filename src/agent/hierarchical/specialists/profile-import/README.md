# Profile Import Specialist (Tier 3)

The Profile Import Specialist imports and parses resume/CV files to extract structured profile data and populate the user's profile.

## Responsibilities

1. **File Parsing**: Handle PDF and DOCX resume files
2. **Data Extraction**: Extract structured information from resume content
3. **Metadata Extraction**: Identify skills, technologies, companies, roles, dates, metrics
4. **Profile Population**: Use profile state tools to populate extracted data
5. **Import Summary**: Provide clear summary of what was imported

## Tools Available

The specialist has access to profile state tools and the finalize import tool:

### Profile State Tools (17 tools)
- `update_about_me_data` - Update about me section
- `add_new_experience_data` - Add new experience item
- `update_experience_data` - Update existing experience item
- `add_new_education_data` - Add new education item
- `update_education_data` - Update existing education item
- `add_new_skills_data` - Add new skills item
- `update_skills_data` - Update existing skills item
- `add_new_certifications_data` - Add new certification
- `update_certifications_data` - Update existing certification
- `add_new_projects_data` - Add new project
- `update_projects_data` - Update existing project
- `add_new_publications_data` - Add new publication
- `update_publications_data` - Update existing publication
- `add_new_awards_data` - Add new award
- `update_awards_data` - Update existing award
- `add_new_volunteer_experience_data` - Add new volunteer experience
- `update_volunteer_experience_data` - Update existing volunteer experience

### Profile Reading Tools (5 tools)
- `get_about_me` - Get about me section
- `get_skills_summary` - Get skills summary
- `get_profile_section` - Get specific profile section
- `list_profile_section_items` - List all items in a section
- `get_section_item` - Get individual section item

### Import Tool
- `finalize_import_tool` - Signal completion of import process

**Total: 23 tools**

## Data Extraction Guidelines

### Experience
- Extract company names, job titles, dates, responsibilities, achievements
- Identify quantifiable metrics and results
- Parse date ranges and calculate durations

### Education
- Extract institutions, degrees, fields of study, dates, GPA if available
- Identify honors and distinctions

### Skills
- Extract technical skills, tools, technologies, soft skills
- Categorize by type (technical, soft, language, tool, framework)

### Projects
- Extract project names, descriptions, technologies used, dates
- Identify achievements and outcomes

### Certifications
- Extract certification names, issuers, dates
- Include credential IDs if available

### Contact Info
- Extract name, email, phone, location, LinkedIn, GitHub
- Parse and structure contact information

## Workflow

1. **Parse Resume**: Extract text and sections from uploaded file
2. **Identify Sections**: Recognize experience, education, skills, projects, etc.
3. **Extract Metadata**: Pull out structured facts (companies, roles, dates, skills, technologies)
4. **Populate Profile**: Use profile state tools to add extracted data
   - Use `add_new_experience_data` for work history
   - Use `add_new_education_data` for education
   - Use `add_new_skills_data` for skills
   - Use `add_new_projects_data` for projects
   - Use `add_new_certifications_data` for certifications
   - Use `update_about_me_data` for summary/bio
5. **Verify**: Check that all data was imported correctly
6. **Finalize**: Call `finalize_import_tool` with a summary of imported data

## System Prompt

The specialist's system prompt focuses on:
- Comprehensive data extraction
- Structured metadata format
- Profile state tool usage
- Verification of imports
- Finalization only when complete

Key instructions:
- Extract ALL available information from the resume
- Use structured metadata format for all data
- Verify each section was populated successfully
- Provide a comprehensive summary of what was imported
- Call `finalize_import_tool` ONLY when everything is complete

## Model Selection

The specialist uses the **quality model** for:
- Accurate data extraction
- Proper metadata structuring
- Comprehensive parsing

## Usage

### As a Subgraph (from Coordinator)

```typescript
const profileImportGraph = profileImportSpecialistService.createGraph(
  authUserId,
  'quality',
);

const result = await profileImportGraph.invoke({
  messages: [new HumanMessage('Import this resume')],
  context: { fileUrl: 'https://...' },
});
```

### Standalone Invocation

```typescript
const graph = profileImportSpecialistService.createGraph(
  authUserId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Parse and import my resume'),
  ],
  context: { fileUrl: 'https://...' },
});
```

## Performance Considerations

- **Token Usage**: ~2000-4000 tokens per import (depends on resume length)
- **Latency**: ~5-10 seconds for complete import
- **No Checkpointing**: Stateless specialist, no persistence needed

## Error Handling

The specialist handles errors gracefully:
- File parsing errors are caught and logged
- Tool invocation errors are caught and logged
- Error messages are returned to the coordinator
- Partial imports are supported (some sections succeed, others fail)

## Testing Strategy

### Unit Tests
- Mock profile data service
- Test data extraction logic
- Verify tool selection
- Test error handling

### Integration Tests
- Test with real profile data service
- Verify end-to-end import workflow
- Test with various resume formats
- Validate data accuracy

## Dependencies

- ProfileDataService
- LlmProxyModule
- LoggerModule

## Files

- `profile-import-specialist.service.ts` - Main service implementation
- `profile-import-specialist.module.ts` - NestJS module definition
- `README.md` - This file
- `index.ts` - Exports

## Related Documentation

- [Profiling Coordinator](../../coordinators/profiling-coordinator/README.md)
- [Profile Section Specialist](../profile-section/README.md)
- [Hierarchical System Overview](../../README.md)
