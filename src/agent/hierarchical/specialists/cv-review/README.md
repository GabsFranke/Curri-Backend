# CV Review Specialist (Tier 3)

The CV Review Specialist validates CV quality and provides actionable feedback to ensure CVs meet professional standards and are optimized for ATS systems.

## Responsibilities

1. **Quality Analysis**: Evaluate content quality, clarity, and professionalism
2. **ATS Optimization**: Check for proper keyword usage and formatting
3. **Completeness Check**: Identify missing or weak sections
4. **Improvement Suggestions**: Provide specific, actionable feedback

## Tools Available

The specialist has access to one lightweight tool:

### get_cv_by_id
- **Purpose**: Retrieves CV content by ID for review
- **Use Case**: Fetch CV data when cvId is provided in context
- **Returns**: Complete CV structure with all sections

## Review Criteria

### 1. Content Quality
- Achievement-oriented language
- Quantifiable results and metrics
- Clear, concise descriptions
- Professional tone

### 2. ATS Optimization
- Relevant keywords naturally integrated
- Standard section headings
- Clean formatting (no tables, columns, or graphics that confuse ATS)
- Proper use of bullet points

### 3. Completeness
- All relevant sections present
- Sufficient detail in each section
- No obvious gaps in employment history
- Contact information complete

### 4. Structure & Formatting
- Logical section order
- Consistent formatting
- Appropriate length (1-2 pages)
- Clear visual hierarchy

## Workflow

1. **Retrieve CV**: Use `get_cv_by_id` if cvId is provided in context
2. **Analyze Content**: Review each section against criteria
3. **Identify Issues**: Note specific problems and weaknesses
4. **Provide Feedback**: Give actionable improvement suggestions
5. **Approval Status**: Indicate if CV is ready or needs revisions

## Output Format

The specialist provides a structured review with:
- Overall assessment (Approved / Needs Revision)
- Section-by-section feedback
- Specific improvement suggestions
- ATS optimization recommendations

## System Prompt

The specialist's system prompt focuses on:
- Thorough but concise analysis
- Specific, actionable feedback
- Constructive criticism
- Industry standards and best practices

## Model Selection

The specialist uses the **quality model** for:
- Accurate content analysis
- Detailed feedback generation
- Professional recommendations

## Usage

### As a Subgraph (from Coordinator)

```typescript
const cvReviewGraph = cvReviewSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await cvReviewGraph.invoke({
  messages: [new HumanMessage('Review this CV')],
  context: { cvId: 'cv-123' },
});
```

### Standalone Invocation

```typescript
const graph = cvReviewSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Review my CV and provide feedback'),
  ],
  shared_artifacts: { cvId: 'cv-123' },
});
```

## Performance Considerations

- **Token Usage**: ~1000-2000 tokens per review
- **Latency**: ~2-4 seconds for comprehensive review
- **No Checkpointing**: Stateless specialist, no persistence needed

## Error Handling

The specialist handles errors gracefully:
- CV retrieval errors are caught and logged
- Error messages are returned to the coordinator
- Partial reviews are supported when possible

## Testing Strategy

### Unit Tests
- Mock CV service
- Test review criteria application
- Verify feedback generation
- Test error handling

### Integration Tests
- Test with real CV service
- Verify end-to-end review workflow
- Test with various CV qualities
- Validate feedback accuracy

## Dependencies

- CvService
- LlmProxyModule
- LoggerModule

## Files

- `cv-review-specialist.service.ts` - Main service implementation
- `cv-review-specialist.module.ts` - NestJS module definition
- `README.md` - This file
- `index.ts` - Exports

## Related Documentation

- [Document Coordinator](../../coordinators/application-coordinator/README.md)
- [CV Content Specialist](../cv-content/README.md)
- [Hierarchical System Overview](../../README.md)
