# Supervisor Agent Architecture

## Position in Hierarchy

```
┌─────────────────────────────────────────────────────────────┐
│                     TIER 1: SUPERVISOR                       │
│                                                               │
│  ┌───────────────────────────────────────────────────────┐  │
│  │         SupervisorAgent (supervisor-agent.service)    │  │
│  │                                                         │  │
│  │  • Analyzes user intent                                │  │
│  │  • Routes to appropriate coordinator(s)                │  │
│  │  • Orchestrates multi-coordinator workflows            │  │
│  │  • Maintains conversation context                      │  │
│  │  • Provides user-friendly responses                    │  │
│  └───────────────────────────────────────────────────────┘  │
│                                                               │
│  Tools Available:                                             │
│  • document_coordinator                                       │
│  • profiling_coordinator                                      │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                   TIER 2: COORDINATORS                       │
│                                                               │
│  ┌──────────────────────┐      ┌──────────────────────┐    │
│  │ DocumentCoordinator  │      │ ProfilingCoordinator │    │
│  │                      │      │                      │    │
│  │ • CV operations      │      │ • Profile operations │    │
│  │ • Template ops       │      │ • Resume import      │    │
│  │ • CV review          │      │ • Profile analysis   │    │
│  └──────────────────────┘      └──────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    TIER 3: SPECIALISTS                       │
│                                                               │
│  • CVContentSpecialist                                        │
│  • TemplateCompositionSpecialist                              │
│  • CVReviewSpecialist                                         │
│  • ProfileSectionSpecialist                                   │
│  • ProfileImportSpecialist                                    │
│  • ProfileAnalysisSpecialist                                  │
│  • ProfileMetadataSpecialist (shared)                         │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     TIER 4: DOMAIN TOOLS                     │
│                                                               │
│  • CV Writer Tools (50+ tools)                                │
│  • Template Designer Tools (13 tools)                         │
│  • Profile Builder Tools (5 tools)                            │
│  • Profile State Tools (17 tools)                             │
│  • Profile Importer Tools                                     │
│  • Metadata Tools (20+ tools)                                 │
└─────────────────────────────────────────────────────────────┘
```

## Supervisor Graph Structure

```
┌─────────┐
│  START  │
└────┬────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│                    AGENT NODE                            │
│                                                           │
│  • Receives user message                                 │
│  • Builds messages with system prompt                    │
│  • Invokes LLM with coordinator tools bound              │
│  • LLM analyzes intent and decides action                │
│  • Returns AIMessage (with or without tool calls)        │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│              CONDITIONAL EDGE                            │
│                                                           │
│  Has tool_calls? ──YES──> TOOLS NODE                    │
│       │                                                   │
│       NO                                                  │
│       │                                                   │
│       ▼                                                   │
│      END                                                  │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│                    TOOLS NODE                            │
│                                                           │
│  • Extracts tool calls from last message                 │
│  • For each tool call:                                   │
│    - Find matching coordinator tool                      │
│    - Invoke tool with args and state context             │
│    - Coordinator executes its workflow                   │
│    - Returns ToolMessage with result                     │
│  • Returns all ToolMessages                              │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│                    AGENT NODE                            │
│                                                           │
│  • Receives ToolMessages from coordinators               │
│  • LLM processes results                                 │
│  • Decides next action:                                  │
│    - Call another coordinator (multi-step workflow)      │
│    - Respond to user (workflow complete)                 │
└─────────────────────────────────────────────────────────┘
     │
     ▼
   (loop back to conditional edge)
```

## State Flow

### Initial State (from user)
```typescript
{
  messages: [HumanMessage("Create a CV for this job")],
  context: { authUserId, sessionId },
  shared_artifacts: {}
}
```

### After Agent Node (LLM decides to call coordinator)
```typescript
{
  messages: [
    HumanMessage("Create a CV for this job"),
    AIMessage({
      content: "I'll help you create a CV...",
      tool_calls: [{
        id: "call_123",
        name: "document_coordinator",
        args: {
          task: "create_cv",
          query: "Create a CV for software engineer role",
          context: { jobDescription: "..." }
        }
      }]
    })
  ],
  context: { authUserId, sessionId },
  shared_artifacts: {}
}
```

### After Tools Node (coordinator completes)
```typescript
{
  messages: [
    HumanMessage("Create a CV for this job"),
    AIMessage({ ... tool_calls ... }),
    ToolMessage({
      content: "CV created successfully with ID: cv-123",
      tool_call_id: "call_123",
      name: "document_coordinator"
    })
  ],
  context: { authUserId, sessionId },
  shared_artifacts: {
    cvId: "cv-123",
    lastCoordinator: "document_coordinator",
    task: "create_cv"
  }
}
```

### After Agent Node (final response)
```typescript
{
  messages: [
    HumanMessage("Create a CV for this job"),
    AIMessage({ ... tool_calls ... }),
    ToolMessage({ ... }),
    AIMessage({
      content: "Your CV is ready! I've created a tailored CV..."
    })
  ],
  context: { authUserId, sessionId },
  shared_artifacts: {
    cvId: "cv-123",
    lastCoordinator: "document_coordinator",
    task: "create_cv"
  }
}
```

## Coordinator Tool Invocation

When the supervisor invokes a coordinator tool:

1. **Tool Wrapper** (`createDocumentCoordinatorTool`):
   - Receives tool arguments (task, query, context)
   - Uses `getCurrentTaskInput<AgentState>()` to access supervisor state
   - Creates coordinator graph
   - Invokes coordinator with query and parent state

2. **Coordinator Graph**:
   - Receives initial state with query
   - Has access to parent (supervisor) state via context
   - Orchestrates specialist agents
   - Returns final state with results

3. **Tool Wrapper Returns**:
   - Extracts final message from coordinator
   - Extracts artifacts (cvId, templateId, etc.)
   - Returns ToolMessage with content and artifacts

## Multi-Coordinator Workflows

Example: "Import my resume and create a CV"

```
User Message
    ↓
Supervisor Agent (analyzes intent)
    ↓
Calls profiling_coordinator (import_resume)
    ↓
ProfileImportSpecialist imports resume
    ↓
Returns to Supervisor with import summary
    ↓
Supervisor analyzes result
    ↓
Calls document_coordinator (create_cv)
    ↓
CVContentSpecialist generates CV
    ↓
Returns to Supervisor with cvId
    ↓
Supervisor provides final response to user
```

## Error Handling

### Coordinator Failure
```typescript
// If coordinator fails
ToolMessage({
  content: "Error: Failed to complete document operation - ...",
  tool_call_id: "call_123",
  name: "document_coordinator"
})

// Supervisor receives error and can:
// 1. Explain the issue to user
// 2. Suggest alternative approach
// 3. Try different coordinator
// 4. Ask for clarification
```

### Graceful Degradation
- Coordinator errors don't crash supervisor
- Supervisor can continue conversation
- User receives helpful error messages
- Partial results preserved in shared_artifacts

## Integration Points

### AgentRouter (Task 12)
```typescript
// Route to supervisor by default
if (shouldUseMultiAgent(userId)) {
  return supervisorAgentService.createGraph(userId, sessionId);
} else {
  return legacyAgentRouter.getRoute(messages);
}
```

### AgentStreamingService (Task 13)
```typescript
// Stream supervisor responses
const supervisorGraph = supervisorAgentService.createGraph(
  userId,
  sessionId,
  'quality'
);

// Add checkpointer for conversation persistence
const graphWithCheckpoint = supervisorGraph.withConfig({
  checkpointer: memoryCheckpointer
});

// Stream events
for await (const event of graphWithCheckpoint.streamEvents(...)) {
  // Handle supervisor events
  // Track hierarchy (supervisor → coordinator → specialist)
  // Extract token usage at each tier
}
```

## Performance Considerations

### Model Selection
- **Supervisor**: Uses 'quality' model for better intent analysis
- **Coordinators**: Use 'fast' model for efficient routing
- **Specialists**: Use appropriate model based on task complexity

### Parallel Execution
- Coordinators can invoke multiple specialists in parallel
- Supervisor invokes coordinators sequentially (for now)
- Future: Parallel coordinator invocation for independent tasks

### Token Usage
- Supervisor: ~500-1000 tokens per turn (intent analysis)
- Coordinators: ~300-500 tokens per turn (routing)
- Specialists: ~1000-3000 tokens per turn (actual work)
- Total: ~2000-5000 tokens per simple workflow

## Monitoring

### Metrics to Track
- Supervisor invocations per user
- Coordinator selection distribution
- Multi-coordinator workflow frequency
- Average workflow completion time
- Error rates by coordinator
- Token usage per tier

### Logging
```typescript
// Supervisor logs
logger.debug('Supervisor Agent node - processing N messages');
logger.debug('Routing to tools - N tool calls');
logger.debug('Invoking coordinator tool: document_coordinator');
logger.debug('Coordinator tool completed successfully');
logger.debug('Routing to END - workflow complete');
```

## Next Steps

1. **Integration with AgentRouter** (Task 12)
2. **Integration with AgentStreamingService** (Task 13)
3. **End-to-end testing** (Task 14)
4. **Monitoring and logging** (Task 15)
5. **Feature flag implementation** (Task 16)
6. **Gradual rollout** (Task 18)
