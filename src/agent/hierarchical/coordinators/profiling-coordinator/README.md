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

## Implementation Status

✅ **Completed**:
- Profiling Coordinator Service
- Profiling Coordinator Module
- Profiling Coordinator Tool Wrapper
- System prompt design
- Workflow orchestration logic
- State management
- Error handling

## Next Steps

1. Integrate with Supervisor Agent
2. Add comprehensive unit tests
3. Add integration tests
4. Performance testing and optimization
5. Monitor and refine workflows based on usage

## Related Documentation

- [Design Document](../../../../specs/hierarchical-multi-agent-architecture/design.md)
- [Requirements Document](../../../../specs/hierarchical-multi-agent-architecture/requirements.md)
- [Profile Section Specialist](../../specialists/profile-section/README.md)
- [Profile Import Specialist](../../specialists/profile-import/README.md)
- [Profile Analysis Specialist](../../specialists/profile-analysis/README.md)
