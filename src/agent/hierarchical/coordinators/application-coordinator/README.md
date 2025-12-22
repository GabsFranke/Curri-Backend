# Document Coordinator (Tier 2)

The Document Coordinator orchestrates all CV and template-related operations by delegating to specialist agents and managing document workflows.

## Responsibilities

1. **Workflow Orchestration**: Determine which specialists to invoke and in what order
2. **CV Creation**: Coordinate content generation and review workflows
3. **Template Management**: Coordinate template creation and customization
4. **Quality Assurance**: Ensure documents meet quality standards before completion

## Available Specialists

The coordinator can route to three specialists:

### CV Content Specialist
- **Purpose**: Generates tailored CV content using all CV writer tools
- **Use Cases**:
  - Create new CVs
  - Edit existing CVs
  - Tailor content to job descriptions
  - Optimize for ATS systems

### Template Composition Specialist
- **Purpose**: Creates and customizes CV templates
- **Use Cases**:
  - Create new templates
  - Customize existing templates
  - Design HTML/CSS structures
  - Apply style variables

### CV Review Specialist
- **Purpose**: Reviews and validates CV quality
- **Use Cases**:
  - Assess content quality
  - Check ATS optimization
  - Identify completeness gaps
  - Provide improvement suggestions

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                 DOCUMENT COORDINATOR                         │
│                                                               │
│  ┌────────────┐                                              │
│  │   START    │                                              │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────┐                                              │
│  │   AGENT    │ ← LLM plans workflow, returns routing       │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │  CONDITIONAL EDGE                  │                     │
│  │  • cv_content_specialist           │                     │
│  │  • template_composition_specialist │                     │
│  │  • cv_review_specialist            │                     │
│  │  • END (return to supervisor)      │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌─────────────────────────────────────┐                    │
│  │  SPECIALIST SUBGRAPHS               │                    │
│  │  (execute and return to agent)      │                    │
│  └─────────────────────────────────────┘                    │
└─────────────────────────────────────────────────────────────┘
```

## Routing Mechanism

The coordinator uses XML-based routing tags in its responses:

```xml
<routing>
  <next>specialist_name</next>
  <reasoning>brief explanation</reasoning>
</routing>
```

Valid routing targets:
- `cv_content_specialist` - For CV content generation
- `template_composition_specialist` - For template creation/customization
- `cv_review_specialist` - For CV quality review
- `__end__` - When task is complete, return to supervisor

If no routing tags are provided, the coordinator returns to the supervisor (same as `__end__`).

## Common Workflows

### Create CV Workflow
```
Supervisor → Document Coordinator
  ↓
Coordinator plans workflow
  ↓
Routes to: cv_content_specialist
  ↓
CV Content Specialist generates content
  ↓
Returns to: Coordinator with cvId
  ↓
Coordinator routes to: __end__
  ↓
Returns to: Supervisor
```

### Create and Review CV Workflow
```
Supervisor → Document Coordinator
  ↓
Coordinator plans workflow
  ↓
Routes to: cv_content_specialist
  ↓
CV Content Specialist generates content
  ↓
Returns to: Coordinator with cvId
  ↓
Coordinator routes to: cv_review_specialist
  ↓
CV Review Specialist validates quality
  ↓
Returns to: Coordinator with review results
  ↓
Coordinator routes to: __end__
  ↓
Returns to: Supervisor
```

### Create Template Workflow
```
Supervisor → Document Coordinator
  ↓
Coordinator plans workflow
  ↓
Routes to: template_composition_specialist
  ↓
Template Specialist creates template
  ↓
Returns to: Coordinator with templateId
  ↓
Coordinator routes to: __end__
  ↓
Returns to: Supervisor
```

## State Management

### Checkpointing
The coordinator uses independent checkpointing (checkpointer: true) to maintain task memory:
- Tracks workflow progress
- Preserves specialist results
- Maintains task context separate from supervisor

### State Fields
- `messages`: Conversation history
- `active_agent`: Set to 'application_coordinator' when active
- `active_specialist`: Currently active specialist (if any)
- `shared_artifacts`: Data passed between specialists (cvId, templateId)

## System Prompt

The coordinator's system prompt focuses on:
- Strategic workflow planning
- Clear communication with users
- Specialist delegation
- Progress tracking
- Result summarization

Key instructions:
- Always include `<routing>` XML block when delegating
- Route to `__end__` when workflow is complete
- Track artifacts (cvId, templateId)
- Provide clear summaries

## Model Selection

The coordinator uses the **fast model** for:
- Efficient routing decisions
- Quick workflow planning
- Lower token costs

Specialists use the **quality model** for actual content operations.

## Error Handling

The coordinator handles errors at multiple levels:

1. **Specialist Failures**: Catches errors from specialist invocations
2. **Invalid Routing**: Validates routing decisions against allowed nodes
3. **LLM Failures**: Manages LLM invocation errors with retry logic
4. **Graceful Degradation**: Returns partial results when possible

## Usage

### Creating a Coordinator Graph

```typescript
const coordinatorGraph = documentCoordinatorService.createGraph(
  authUserId,
  sessionId,
  'fast', // model group
);
```

### Invoking the Coordinator

```typescript
const result = await coordinatorGraph.invoke({
  messages: [new HumanMessage('Create a CV for software engineer role')],
  context: { authUserId, sessionId },
});
```

## Performance Considerations

- **Token Usage**: ~300-500 tokens per turn for routing decisions
- **Latency**: ~1-2 seconds for workflow planning
- **Checkpointing**: Independent task memory for workflow state

## Testing Strategy

### Unit Tests
- Mock specialist services
- Test workflow orchestration logic
- Verify state passing
- Test error handling

### Integration Tests
- Test with real specialist services
- Verify end-to-end workflows
- Test state context injection
- Validate artifact management

## Dependencies

- CVContentSpecialist (Tier 3)
- TemplateCompositionSpecialist (Tier 3)
- CVReviewSpecialist (Tier 3)
- LlmProxyModule
- LoggerModule

## Files

- `application-coordinator.service.ts` - Main service implementation
- `application-coordinator.module.ts` - NestJS module definition
- `README.md` - This file

## Related Documentation

- [CV Content Specialist](../../specialists/cv-content/README.md)
- [Template Composition Specialist](../../specialists/template-composition/README.md)
- [CV Review Specialist](../../specialists/cv-review/README.md)
- [Hierarchical System Overview](../../README.md)
