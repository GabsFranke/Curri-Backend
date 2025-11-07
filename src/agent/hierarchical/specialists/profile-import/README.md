# Profile Import Specialist

## Overview

The Profile Import Specialist is a Tier 3 specialist agent responsible for importing and parsing resume/CV data to populate user profiles.

## Responsibilities

- **File Parsing**: Handle PDF and DOCX resume files
- **Data Extraction**: Extract structured information from resume content
- **Metadata Extraction**: Identify skills, technologies, companies, roles, dates, metrics
- **Profile Population**: Use profile state tools to populate extracted data
- **Import Summary**: Provide clear summary of what was imported

## Tools Available

The specialist has access to:

1. **Profile State Tools** (from profile-builder toolkit):
   - `add_new_experience_data` - Add work experience
   - `add_new_education_data` - Add education
   - `add_new_skills_data` - Add skills
   - `add_new_projects_data` - Add projects
   - `add_new_certifications_data` - Add certifications
   - `add_new_awards_data` - Add awards
   - `add_new_publications_data` - Add publications
   - `add_new_volunteer_experience_data` - Add volunteer work
   - `update_about_me_data` - Update about me section

2. **Profile Reading Tools**:
   - `get_user_profile` - Get complete profile
   - `get_profile_section` - Get specific section
   - `list_profile_section` - List section items

3. **Import Tools**:
   - `finalize_import_tool` - Signal completion of import

## Standard Workflow

1. **Parse Resume**: Extract text and sections from uploaded file
2. **Identify Sections**: Recognize experience, education, skills, projects, etc.
3. **Extract Metadata**: Pull out structured facts (companies, roles, dates, skills, technologies)
4. **Populate Profile**: Use profile state tools to add extracted data
5. **Verify**: Check that all data was imported correctly
6. **Finalize**: Call finalize_import_tool with a summary

## Usage

The specialist is invoked by the Profiling Coordinator as a tool:

```typescript
const result = await profilingCoordinator.invoke({
  messages: [{ role: 'user', content: 'Import resume from uploaded file' }],
  context: {
    task: 'import_resume',
    fileUrl: 'https://...',
    fileType: 'pdf'
  }
});
```

## System Prompt

The specialist uses a focused system prompt that emphasizes:
- Metadata-first approach for data extraction
- Using profile state tools to populate data
- Comprehensive data extraction from resumes
- Verification of imported data
- Clear import summaries

## Tool Reuse

This specialist reuses:
- ALL profile state tools from `backend/src/agent/tools/profile-builder`
- Profile reading tools for verification
- Finalize import tool from `backend/src/agent/tools/profile-importer`

No new tools are created - the specialist orchestrates existing tools to accomplish import tasks.

## Integration

The specialist is wrapped as a tool for the Profiling Coordinator:

```typescript
const profileImportSpecialistTool = createProfileImportSpecialistTool(
  profileImportSpecialistService,
  authUserId,
  logger
);
```

## State Management

The specialist:
- Receives parent state via `getCurrentTaskInput()`
- Passes context to tools via configurable parameter
- Returns artifacts with import summary
- Updates shared_artifacts with imported data

## Error Handling

The specialist handles errors at the tool level and returns structured error responses to the coordinator, allowing the coordinator to decide on retry or alternative approaches.
