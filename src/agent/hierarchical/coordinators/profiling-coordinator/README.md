# Profiling Coordinator

## Overview

The Profiling Coordinator is a Tier 2 coordinator agent responsible for orchestrating all profile-related operations in the hierarchical multi-agent architecture. It manages workflows involving profile data management, resume imports, and profile quality analysis.

## Architecture

```
Supervisor Agent (Tier 1)
    ↓
Profiling Coordinator (Tier 2) ← YOU ARE HERE
    ↓
Specialist Agents (Tier 3)
    ├── Profile Section Specialist
    ├── Profile Import Specialist
    └── Profile Analysis Specialist
```

## Responsibilities

1. **Workflow Orchestration**: Determine which specialist agents to invoke and in what sequence
2. **Profile Management**: Coordinate CRUD operations on profile sections
3. **Resume Import**: Coordinate resume parsing and profile population workflows
4. **Profile Analysis**: Coordinate profile quality assessment and gap identification

## Available Specialists

### Profile Section Specialist
- **Purpose**: Manages profile sections using all profile builder and state tools
- **Use Cases**: 
  - Add/update/delete profile sections
  - Extract and manage metadata
  - Enrich profile data

### Profile Import Specialist
- **Purpose**: Imports and parses resume/CV files
- **Use Cases**:
  - Parse PDF/DOCX files
  - Extract structured data
  - Populate profile sections

### Profile Analysis Specialist
- **Purpose**: Analyzes profile completeness and quality
- **Use Cases**:
  - Assess profile completeness
  - Identify gaps and weaknesses
  - Provide improvement recommendations

## Common Workflows

### 1. Manage Profile Workflow
```
User Request → Profiling Coordinator
    ↓
Profile Section Specialist
    ↓
Profile Builder/State Tools
    ↓
Return: Summary of changes
```

### 2. Import Resume Workflow
```
User Request → Profiling Coordinator
    ↓
Profile Import Specialist
    ↓
Profile State Tools + Import Tools
    ↓
(Optional) Profile Analysis Specialist
    ↓
Return: Import summary + completeness metrics
```

### 3. Analyze Profile Workflow
```
User Request → Profiling Coordinator
    ↓
Profile Analysis Specialist
    ↓
Profile Reading Tools
    ↓
Return: Analysis results + recommendations
```

### 4. Profile Enrichment Workflow
```
User Request → Profiling Coordinator
    ↓
Profile Analysis Specialist (identify gaps)
    ↓
Profile Section Specialist (fill gaps)
    ↓
Return: Enrichment summary
```

## Tool Schema

### Input Schema
```typescript
{
  task: 'manage_profile' | 'import_resume' | 'analyze_profile',
  query: string,  // Natural language description
  context?: {
    fileUrl?: string,
    sectionToAnalyze?: string,
  }
}
```

### Output Artifacts
```typescript
{
  profileData?: Record<string, unknown>,
  importSummary?: string,
  analysisResults?: {
    completenessPercentage: number,
    sectionScores: Record<string, number>,
    gaps: string[],
    recommendations: string[],
  },
  completenessPercentage?: number,
  lastCoordinator: 'profiling_coordinator',
  task: string,
}
```

## System Prompt Strategy

The coordinator's system prompt focuses on:
- **Strategic Planning**: Think before acting, plan the workflow
- **Clear Communication**: Explain the plan to the user
- **Specialist Delegation**: Use specialists for focused tasks
- **Progress Tracking**: Monitor what's been completed
- **Result Summarization**: Provide clear summaries

## State Management

### Input State
- Receives parent (supervisor) state via `getCurrentTaskInput()`
- Accesses conversation history and shared artifacts
- Inherits context from supervisor

### Output State
- Returns updated messages with coordinator response
- Updates shared_artifacts with profile data and metrics
- Tracks coordinator execution in hierarchy

## Error Handling

The coordinator handles errors at multiple levels:

1. **Specialist Failures**: Catches errors from specialist invocations
2. **Tool Failures**: Handles tool execution errors
3. **LLM Failures**: Manages LLM invocation errors with retry logic
4. **Graceful Degradation**: Returns partial results when possible

## Performance Considerations

- Uses **fast model** for routing decisions (coordinator-level)
- Specialists use **quality model** for content operations
- Supports parallel specialist execution where appropriate
- No checkpointing (coordinators are stateless)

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

## Usage Example

```typescript
// Create coordinator service
const coordinator = new ProfilingCoordinatorService(
  llmProxyService,
  profileSectionSpecialistService,
  profileImportSpecialistService,
  profileAnalysisSpecialistService,
  logger,
);

// Create graph
const graph = coordinator.createGraph(
  'user123',
  'session456',
  'fast',
);

// Invoke coordinator
const result = await graph.invoke({
  messages: [new HumanMessage('Analyze my profile completeness')],
  context: { task: 'analyze_profile' },
});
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
- `profile_section_specialist` - For profile CRUD operations
- `profile_import_specialist` - For resume import/parsing
- `profile_analysis_specialist` - For profile quality assessment
- `__end__` - When task is complete, return to supervisor

If no routing tags are provided, the coordinator returns to the supervisor (same as `__end__`).

## State Management

### Checkpointing
The coordinator uses independent checkpointing (checkpointer: true) to maintain task memory:
- Tracks workflow progress
- Preserves specialist results
- Maintains task context separate from supervisor

### State Fields
- `messages`: Conversation history
- `active_agent`: Set to 'profiling_coordinator' when active
- `active_specialist`: Currently active specialist (if any)
- `shared_artifacts`: Data passed between specialists (profileData, completeness metrics)

## Model Selection

The coordinator uses the **fast model** for:
- Efficient routing decisions
- Quick workflow planning
- Lower token costs

Specialists use the **quality model** for actual content operations.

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

- ProfileSectionSpecialist (Tier 3)
- ProfileImportSpecialist (Tier 3)
- ProfileAnalysisSpecialist (Tier 3)
- LlmProxyModule
- LoggerModule

## Files

- `profiling-coordinator.service.ts` - Main service implementation
- `profiling-coordinator.module.ts` - NestJS module definition
- `README.md` - This file
- `index.ts` - Exports

## Related Documentation

- [Profile Section Specialist](../../specialists/profile-section/README.md)
- [Profile Import Specialist](../../specialists/profile-import/README.md)
- [Profile Analysis Specialist](../../specialists/profile-analysis/README.md)
- [Hierarchical System Overview](../../README.md)
