# Profile Section Specialist

## Overview

The Profile Section Specialist is a Tier 3 specialist agent responsible for managing user profile data. It handles CRUD operations for all profile sections using a metadata-first approach.

## Responsibilities

- **Profile CRUD Operations**: Create, read, update, and delete profile sections
- **Metadata Management**: Extract and manage structured facts (skills, technologies, companies, roles, dates, metrics)
- **Data Enrichment**: Enhance profile data with additional context and details
- **Quality Assurance**: Ensure profile data is complete, accurate, and well-structured

## Tools Available

The specialist reuses ALL existing profile builder and profile state tools:

### Reading Tools (5 tools)
- `get_about_me` - Get about me section
- `get_skills_summary` - Get skills summary
- `get_profile_section` - Get specific profile section
- `list_profile_section` - List all items in a section
- `get_section_item` - Get individual section item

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

### Metadata Tools (Multiple tools)
- Single record metadata tools for surgical updates
- Multi-item metadata tools for batch operations

**Total: 40+ tools**

## Usage Pattern

### As a Tool (from Coordinator)

```typescript
const profileSectionTool = createProfileSectionSpecialistTool(
  profileSectionSpecialistService,
  authUserId,
  logger,
);

// Invoke from coordinator
const result = await profileSectionTool.invoke({
  query: 'Add my experience at Google as a Senior Software Engineer',
  context: {
    sectionType: 'experience',
  },
});
```

### As a Standalone Agent

```typescript
const graph = profileSectionSpecialistService.createGraph(
  authUserId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Update my skills to include React and TypeScript'),
  ],
});
```

## Workflow

1. **Load Profile**: Use reading tools to see current profile state
2. **Analyze Request**: Understand what section/operation is needed
3. **Extract Metadata**: Identify structured facts from user input
4. **Execute Operation**: Use appropriate tools for CRUD operations
5. **Verify**: Check that changes were applied correctly
6. **Report**: Summarize what was created/updated

## Metadata-First Approach

The specialist follows a metadata-first approach:

1. Extract structured facts (skills, technologies, companies, roles, dates, metrics)
2. Store metadata in structured fields
3. Create narrative content based on metadata
4. Ensure consistency between metadata and narrative

## Profile Sections

- **About Me**: Professional summary and contact information
- **Experience**: Work history with roles, companies, dates, achievements
- **Education**: Academic background with institutions, degrees, dates
- **Skills**: Technical and soft skills with proficiency levels
- **Projects**: Personal and professional projects with descriptions
- **Certifications**: Professional certifications with dates and issuers
- **Awards**: Recognition and achievements
- **Publications**: Articles, papers, and other publications
- **Volunteer**: Volunteer work and community involvement

## System Prompt

The specialist uses a comprehensive system prompt that:
- Explains the metadata-first approach
- Provides guidance on tool selection
- Emphasizes data accuracy and completeness
- Includes workflow instructions

## Error Handling

The specialist handles errors gracefully:
- Tool invocation errors are caught and logged
- Error messages are returned to the coordinator
- Partial success is supported (some operations succeed, others fail)

## Testing

Unit tests should cover:
- Profile CRUD operations
- Metadata extraction and management
- Tool selection logic
- Error handling
- State management

## Integration

The specialist integrates with:
- **Profiling Coordinator**: Primary parent agent
- **Profile Data Service**: Database operations
- **LLM Proxy Service**: Language model access
- **Logger Service**: Logging and monitoring

## Performance Considerations

- Uses quality model by default for accurate metadata extraction
- No checkpointing (specialists are stateless)
- Efficient tool selection based on operation type
- Batch operations supported via metadata tools

## Future Enhancements

- Support for profile validation rules
- Automated profile completeness scoring
- Profile optimization suggestions
- Integration with Profile Metadata Specialist for enhanced extraction
