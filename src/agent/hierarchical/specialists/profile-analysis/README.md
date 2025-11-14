# Profile Analysis Specialist (Tier 3)

The Profile Analysis Specialist evaluates user profiles to identify gaps, assess quality, and provide actionable recommendations for improvement.

## Responsibilities

1. **Completeness Analysis**: Assess which profile sections are complete, incomplete, or missing
2. **Quality Scoring**: Evaluate the quality and depth of information in each section
3. **Gap Identification**: Identify missing metadata, weak descriptions, and incomplete information
4. **Recommendations**: Provide specific, actionable suggestions for profile improvement

## Tools Available

The specialist has access to profile reading tools:

### get_user_profile
- **Purpose**: Retrieves complete profile data for analysis
- **Use Case**: Get a comprehensive view of all profile sections
- **Returns**: Complete profile structure with all sections

### get_profile_section
- **Purpose**: Retrieves data for a specific profile section
- **Use Case**: Get detailed information about a particular section
- **Parameters**: sectionType (aboutMe, experience, education, skills, etc.)
- **Returns**: Section data

### list_profile_section_items
- **Purpose**: Lists summary data for items in multi-item profile sections
- **Use Case**: Get an overview of section items
- **Parameters**: sectionType (experience, education, skills, etc.)
- **Returns**: Array of summary information

**Total: 3 tools**

## Analysis Criteria

### 1. Section Completeness
- **About Me**: Professional summary present and detailed
- **Experience**: Work history with achievements and metrics
- **Education**: Academic background with relevant details
- **Skills**: Technical and soft skills categorized
- **Projects**: Portfolio items with descriptions
- **Certifications**: Professional credentials
- **Awards**: Recognition and achievements
- **Publications**: Academic or professional publications
- **Volunteer**: Community involvement

### 2. Content Quality
- Achievement-oriented descriptions
- Quantifiable results and metrics
- Clear, professional language
- Relevant keywords and technologies
- Proper dates and locations
- Detailed responsibilities and impact

### 3. Metadata Richness
- Skills and technologies identified
- Companies and roles documented
- Dates and durations complete
- Locations specified
- Metrics and achievements quantified
- Certifications and education verified

### 4. Profile Strength
- Overall completeness percentage
- Section-by-section quality scores
- Competitive positioning
- ATS optimization readiness

## Workflow

1. **Retrieve Profile**: Use `get_user_profile` to fetch complete profile data
2. **Analyze Sections**: Evaluate each section for completeness and quality
3. **Calculate Scores**: Determine completeness percentage and quality scores
4. **Identify Gaps**: Note missing information and weak areas
5. **Provide Recommendations**: Give specific, prioritized improvement suggestions

## Output Format

The specialist provides a structured analysis with:
- Overall completeness percentage (0-100%)
- Section-by-section analysis with quality scores
- Identified gaps and missing information
- Prioritized recommendations for improvement
- Estimated impact of each recommendation

## Scoring Guidelines

- **90-100%**: Excellent - Profile is comprehensive and competitive
- **75-89%**: Good - Profile is solid with minor gaps
- **60-74%**: Fair - Profile needs improvement in several areas
- **Below 60%**: Needs Work - Significant gaps and missing information

## System Prompt

The specialist's system prompt focuses on:
- Thorough but concise analysis
- Specific, actionable feedback
- Constructive criticism
- Industry standards and best practices
- Prioritized recommendations by impact

Key instructions:
- Be thorough but concise
- Focus on high-impact improvements
- Provide examples when suggesting changes
- Consider industry standards and best practices
- Prioritize recommendations by impact

## Model Selection

The specialist uses the **quality model** for:
- Accurate profile analysis
- Detailed quality assessment
- Professional recommendations

## Usage

### As a Subgraph (from Coordinator)

```typescript
const profileAnalysisGraph = profileAnalysisSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await profileAnalysisGraph.invoke({
  messages: [new HumanMessage('Analyze my profile completeness')],
  context: { authUserId, sessionId },
});
```

### Standalone Invocation

```typescript
const graph = profileAnalysisSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Check my profile and tell me what\'s missing'),
  ],
});
```

## Performance Considerations

- **Token Usage**: ~1500-3000 tokens per analysis
- **Latency**: ~3-6 seconds for comprehensive analysis
- **No Checkpointing**: Stateless specialist, no persistence needed

## Error Handling

The specialist handles errors gracefully:
- Profile retrieval errors are caught and logged
- Error messages are returned to the coordinator
- Partial analysis is supported when possible

## Testing Strategy

### Unit Tests
- Mock profile data service
- Test analysis criteria application
- Verify scoring logic
- Test error handling

### Integration Tests
- Test with real profile data service
- Verify end-to-end analysis workflow
- Test with various profile qualities
- Validate recommendation accuracy

## Dependencies

- ProfileDataService
- LlmProxyModule
- LoggerModule

## Files

- `profile-analysis-specialist.service.ts` - Main service implementation
- `profile-analysis-specialist.module.ts` - NestJS module definition
- `README.md` - This file

## Related Documentation

- [Profiling Coordinator](../../coordinators/profiling-coordinator/README.md)
- [Profile Section Specialist](../profile-section/README.md)
- [Hierarchical System Overview](../../README.md)
