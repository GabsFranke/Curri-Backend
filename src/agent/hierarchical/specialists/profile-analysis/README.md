# Profile Analysis Specialist

## Overview

The Profile Analysis Specialist is a Tier 3 agent responsible for analyzing profile completeness and quality. It evaluates user profiles to identify gaps, assess quality, and provide actionable recommendations for improvement.

## Purpose

- Assess profile completeness across all sections
- Calculate quality scores for profile sections
- Identify metadata gaps and missing information
- Provide specific, prioritized improvement recommendations
- Evaluate profile strength and competitiveness
- Check ATS optimization readiness

## Architecture

### Service: `ProfileAnalysisSpecialistService`

**Location**: `profile-analysis-specialist.service.ts`

**Responsibilities**:
- Creates LangGraph StateGraph for profile analysis
- Implements LLM-based analysis with profile reading tools
- Provides structured analysis with completeness metrics
- Generates actionable recommendations

**Tools Available**:
- `get_user_profile`: Retrieves complete profile data
- `get_profile_section`: Retrieves specific section data
- `list_profile_section`: Lists items in multi-item sections

**Key Features**:
- LLM-based analysis using quality models
- Profile reading tools for data retrieval
- Structured output with completeness percentage
- Section-by-section quality scoring
- Prioritized recommendations by impact

### Tool Wrapper: `createProfileAnalysisSpecialistTool`

**Location**: `../../tools/specialist-tools/profile-analysis-specialist.tool.ts`

**Responsibilities**:
- Wraps the specialist as a tool for coordinators
- Handles state context injection from parent coordinator
- Manages specialist invocation and response formatting
- Returns Command objects with analysis results

**Input Schema** (`ProfileAnalysisSpecialistSchema`):
```typescript
{
  query: string;              // Description of analysis to perform
  context?: {
    sectionToAnalyze?: string; // Optional: specific section to focus on
  };
}
```

**Output**:
- Structured analysis with completeness percentage
- Section-by-section quality scores
- Identified gaps and missing information
- Prioritized recommendations for improvement

## Usage

### From Profiling Coordinator

```typescript
// Coordinator invokes Profile Analysis Specialist
const analysisResult = await profileAnalysisSpecialistTool.invoke({
  query: 'Analyze the user profile and identify areas for improvement',
  context: {
    sectionToAnalyze: 'experience', // Optional: focus on specific section
  },
});
```

### Standalone Testing

```typescript
// Create specialist graph
const specialistGraph = profileAnalysisSpecialistService.createGraph(
  'user123',
  'session456',
  'quality',
);

// Invoke with query
const result = await specialistGraph.invoke({
  messages: [
    new HumanMessage('Analyze my profile completeness and provide recommendations'),
  ],
  context: { authUserId: 'user123' },
});
```

## Analysis Criteria

### Section Completeness
- About Me: Professional summary present and detailed
- Experience: Work history with achievements and metrics
- Education: Academic background with relevant details
- Skills: Technical and soft skills categorized
- Projects: Portfolio items with descriptions
- Certifications: Professional credentials
- Awards: Recognition and achievements
- Publications: Academic or professional publications
- Volunteer: Community involvement

### Content Quality
- Achievement-oriented descriptions
- Quantifiable results and metrics
- Clear, professional language
- Relevant keywords and technologies
- Proper dates and locations
- Detailed responsibilities and impact

### Metadata Richness
- Skills and technologies identified
- Companies and roles documented
- Dates and durations complete
- Locations specified
- Metrics and achievements quantified
- Certifications and education verified

### Profile Strength
- Overall completeness percentage (0-100%)
- Section-by-section quality scores
- Competitive positioning
- ATS optimization readiness

## Scoring Guidelines

- **90-100%**: Excellent - Profile is comprehensive and competitive
- **75-89%**: Good - Profile is solid with minor gaps
- **60-74%**: Fair - Profile needs improvement in several areas
- **Below 60%**: Needs Work - Significant gaps and missing information

## Standard Workflow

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

## Dependencies

- **LlmProxyModule**: For LLM access (quality models)
- **ProfileDataModule**: For profile data retrieval
- **LoggerModule**: For logging and debugging

## Testing

### Unit Tests
- Test specialist with mocked profile data
- Test completeness analysis
- Test gap identification
- Test quality scoring
- Mock LLM responses for consistent testing

### Integration Tests
- Test tool invocation from coordinator
- Test state context injection
- Test Command object returns
- Test error handling

## Error Handling

The specialist handles errors gracefully:
- Tool invocation errors are caught and logged
- Profile retrieval errors return user-friendly messages
- LLM errors are caught and reported to coordinator
- All errors include context for debugging

## Performance Considerations

- Uses quality models for thorough analysis
- Profile reading tools are lightweight
- Analysis is comprehensive but concise
- Recommendations are prioritized by impact

## Future Enhancements

- Add industry-specific analysis criteria
- Implement competitive benchmarking
- Add profile strength visualization
- Support for custom analysis templates
- Integration with job market data
