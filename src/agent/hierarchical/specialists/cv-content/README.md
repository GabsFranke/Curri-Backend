# CV Content Specialist (Tier 3)

The CV Content Specialist transforms user profile data into compelling, job-specific CV content that is optimized for both ATS systems and human readers.

## Responsibilities

1. **Job Description Analysis**: Extract key skills, technologies, and qualifications from job descriptions
2. **Content Generation**: Create achievement-oriented content for all CV sections
3. **ATS Optimization**: Naturally integrate relevant keywords throughout the CV
4. **Strategic Selection**: Choose the most relevant experience and skills for the target role

## Tools Available

The specialist reuses ALL existing CV writer tools (50+ tools):

### Foundational Tools
- `create_cv` - Initialize a new CV
- `get_cv_by_id` - Retrieve CV by ID
- `list_user_cvs` - List all user CVs
- `delete_cv` - Remove a CV
- `get_user_profile` - Retrieve complete profile data
- `list_available_templates` - Browse templates

### About Me Tools
- `set_about_me` - Set about me section
- `get_about_me` - Get about me section

### Summary Tools
- `set_summary` - Set professional summary
- `get_summary` - Get professional summary

### Experience Tools
- `add_experience` - Add work experience
- `update_experience` - Update work experience
- `remove_experience` - Remove work experience
- `get_experience` - Get experience section
- `list_experience` - List all experience items

### Education Tools
- `add_education` - Add education entry
- `update_education` - Update education entry
- `remove_education` - Remove education entry
- `get_education` - Get education section
- `list_education` - List all education items

### Skills Tools
- `add_skills` - Add skills
- `update_skills` - Update skills
- `remove_skills` - Remove skills
- `get_skills` - Get skills section
- `list_skills` - List all skills

### Projects Tools
- `add_project` - Add project
- `update_project` - Update project
- `remove_project` - Remove project
- `get_projects` - Get projects section
- `list_projects` - List all projects

### Certifications Tools
- `add_certification` - Add certification
- `update_certification` - Update certification
- `remove_certification` - Remove certification
- `get_certifications` - Get certifications section
- `list_certifications` - List all certifications

### Awards Tools
- `add_award` - Add award
- `update_award` - Update award
- `remove_award` - Remove award
- `get_awards` - Get awards section
- `list_awards` - List all awards

### Publications Tools
- `add_publication` - Add publication
- `update_publication` - Update publication
- `remove_publication` - Remove publication
- `get_publications` - Get publications section
- `list_publications` - List all publications

### Volunteer Tools
- `add_volunteer` - Add volunteer experience
- `update_volunteer` - Update volunteer experience
- `remove_volunteer` - Remove volunteer experience
- `get_volunteer` - Get volunteer section
- `list_volunteer` - List all volunteer items

### Languages Tools
- `add_language` - Add language
- `update_language` - Update language
- `remove_language` - Remove language
- `get_languages` - Get languages section
- `list_languages` - List all languages

### Miscellaneous Tools
- `set_template` - Set CV template
- `get_template` - Get current template
- `finalize_cv` - Mark CV as complete

**Total: 50+ tools**

## Workflow

1. **Load Profile**: Use `get_user_profile` to see available data
2. **Analyze Job**: Extract key requirements from the job description
3. **Create/Update CV**: Use appropriate tools for each section
   - Use `create_cv` to initialize
   - Use `set_about_me` for contact info
   - Use `set_summary` for professional summary
   - Use `add_experience` for work history
   - Use `add_education` for academic background
   - Use `add_skills` for skills
   - Use `add_project`, `add_certification`, etc. for other sections
4. **Optimize**: Ensure ATS keywords are naturally integrated
5. **Finalize**: Use `finalize_cv` to mark as complete
6. **Report**: Summarize what was created/updated with cvId

## Content Guidelines

### Achievement-Oriented Language
- Focus on accomplishments, not just responsibilities
- Use action verbs (Led, Developed, Implemented, Achieved)
- Quantify results whenever possible

### Quantifiable Results
- Include metrics and numbers (50% increase, $2M revenue, 10-person team)
- Show impact and scale
- Use specific data points

### ATS Optimization
- Naturally integrate keywords from job description
- Use standard section headings
- Avoid tables, columns, or graphics
- Use bullet points for readability

### Professional Tone
- Clear and concise language
- Industry-appropriate terminology
- Consistent formatting and style

## System Prompt

The specialist's system prompt focuses on:
- Thinking aloud before using tools
- Using the right tool (update vs add vs get)
- Sticking to facts from profile data
- Never inventing information
- ID management for CV operations

Key instructions:
- Load profile first using `get_user_profile`
- Analyze job description for key requirements
- Use appropriate CRUD tools for each section
- Ensure ATS optimization
- Provide clear summaries with cvId

## Model Selection

The specialist uses the **quality model** for:
- Accurate content generation
- Professional writing quality
- Proper keyword integration

## Usage

### As a Subgraph (from Coordinator)

```typescript
const cvContentGraph = cvContentSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await cvContentGraph.invoke({
  messages: [new HumanMessage('Create a CV for software engineer role')],
  context: { jobDescription: '...' },
});
```

### Standalone Invocation

```typescript
const graph = cvContentSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Create a CV tailored to this job description: ...'),
  ],
});
```

## Artifact Management

The specialist returns artifacts in the state:

```typescript
{
  shared_artifacts: {
    cvId: 'cv-123', // Created/updated CV ID
  }
}
```

These artifacts are passed up to the coordinator and supervisor.

## Performance Considerations

- **Token Usage**: ~2000-4000 tokens per CV creation
- **Latency**: ~5-10 seconds for complete CV
- **No Checkpointing**: Stateless specialist, no persistence needed

## Error Handling

The specialist handles errors gracefully:
- Tool invocation errors are caught and logged
- Error messages are returned to the coordinator
- Partial CV creation is supported (some sections succeed, others fail)

## Testing Strategy

### Unit Tests
- Mock CV service and profile data service
- Test content generation logic
- Verify tool selection
- Test error handling

### Integration Tests
- Test with real services
- Verify end-to-end CV creation workflow
- Test with various job descriptions
- Validate content quality

## Dependencies

- CvService
- ProfileDataService
- TemplatesService
- LlmProxyModule
- LoggerModule

## Files

- `cv-content-specialist.service.ts` - Main service implementation
- `cv-content-specialist.module.ts` - NestJS module definition
- `README.md` - This file
- `index.ts` - Exports

## Related Documentation

- [Document Coordinator](../../coordinators/application-coordinator/README.md)
- [CV Review Specialist](../cv-review/README.md)
- [Template Composition Specialist](../template-composition/README.md)
- [Hierarchical System Overview](../../README.md)
