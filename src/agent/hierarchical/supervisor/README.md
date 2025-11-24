# Supervisor Agent (Tier 1)

The Supervisor Agent is the top-level orchestrator in the hierarchical multi-agent system. It analyzes user intent, routes requests to appropriate coordinators, and manages conversation context across the entire workflow.

## Responsibilities

1. **Intent Analysis**: Understand what the user wants to accomplish
2. **Coordinator Selection**: Determine which coordinator(s) to invoke
3. **Workflow Orchestration**: Coordinate multi-step workflows across coordinators
4. **Conversation Management**: Maintain context and provide user-friendly responses
5. **Clarification**: Ask clarifying questions when user intent is ambiguous

## Available Coordinators

The supervisor can route to two coordinators:

### Document Coordinator
- **Purpose**: Handles CV and template operations
- **Use Cases**: 
  - Create/edit CVs
  - Create/customize templates
  - Review CV quality

### Profiling Coordinator
- **Purpose**: Handles profile operations
- **Use Cases**:
  - Manage profile sections
  - Import resumes
  - Analyze profile completeness

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    SUPERVISOR AGENT                          │
│                                                               │
│  ┌────────────┐                                              │
│  │   START    │                                              │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────┐                                              │
│  │   ROUTER   │ ← Checks active_agent for handoff           │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────┐                                              │
│  │   AGENT    │ ← LLM analyzes intent, returns routing      │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │  CONDITIONAL EDGE                  │                     │
│  │  • application_coordinator            │                     │
│  │  • profiling_coordinator           │                     │
│  │  • END (conversation continues)    │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌─────────────────────────────────────┐                    │
│  │  COORDINATOR SUBGRAPHS              │                    │
│  │  (execute and return to agent)      │                    │
│  └─────────────────────────────────────┘                    │
└─────────────────────────────────────────────────────────────┘
```

## Routing Mechanism

The supervisor uses XML-based routing tags in its responses:

```xml
<routing>
  <next>coordinator_name</next>
  <reasoning>brief explanation</reasoning>
</routing>
```

Valid routing targets:
- `application_coordinator` - For CV/template operations
- `profiling_coordinator` - For profile operations
- `__end__` - When task is complete or waiting for user input

If no routing tags are provided, the conversation ends (same as `__end__`).

## Handoff Behavior

When the supervisor routes to a coordinator, it hands off control:
- The coordinator receives subsequent user messages directly
- The supervisor is bypassed until the coordinator completes
- The coordinator routes to `__end__` to hand back control
- Tracked via `active_agent` state field

## Common Workflows

### Single Coordinator Workflow
```
User: "Create a CV for this job"
  ↓
Supervisor analyzes intent
  ↓
Routes to: application_coordinator
  ↓
Document Coordinator handles workflow
  ↓
Returns to: Supervisor
  ↓
Supervisor responds to user
```

### Multi-Coordinator Workflow
```
User: "Import my resume and create a CV"
  ↓
Supervisor analyzes intent
  ↓
Routes to: profiling_coordinator
  ↓
Profiling Coordinator imports resume
  ↓
Returns to: Supervisor with import summary
  ↓
Supervisor analyzes result
  ↓
Routes to: application_coordinator
  ↓
Document Coordinator creates CV
  ↓
Returns to: Supervisor with cvId
  ↓
Supervisor responds to user
```

### Conversational Response
```
User: "What can you help me with?"
  ↓
Supervisor responds directly
  ↓
No routing (defaults to __end__)
  ↓
Conversation continues
```

## State Management

### Checkpointing
The supervisor uses PostgreSQL checkpointing to maintain conversation state across the entire workflow:
- Conversation history persists across sessions
- Shared artifacts are preserved
- Handoff state is tracked

### State Fields
- `messages`: Conversation history
- `active_agent`: Currently active agent (supervisor or coordinator name)
- `active_coordinator`: Currently active coordinator (if any)
- `shared_artifacts`: Data passed between agents (cvId, templateId, profileData)
- `context`: User context (authUserId, sessionId)

## System Prompt

The supervisor's system prompt focuses on:
- Understanding user intent
- Explaining the plan before executing
- Routing to appropriate coordinators
- Providing user-friendly responses
- Handling errors gracefully

Key instructions:
- Always include `<routing>` XML block when delegating
- Route to `__end__` when asking clarifying questions
- Celebrate successes and provide helpful suggestions
- Explain what's happening in simple terms

## Model Selection

The supervisor uses the **quality model** for:
- Better intent analysis
- More accurate routing decisions
- Higher quality conversation

## Error Handling

The supervisor handles errors at multiple levels:

1. **Coordinator Failures**: Catches errors from coordinator invocations
2. **Invalid Routing**: Validates routing decisions against allowed nodes
3. **LLM Failures**: Manages LLM invocation errors with retry logic
4. **Graceful Degradation**: Provides helpful error messages to users

## Usage

### Creating a Supervisor Graph

```typescript
import { createSupervisorGraph } from './supervisor-agent.service';

// Create supervisor graph with checkpointing
const supervisorGraph = await createSupervisorGraph(
  supervisorService,
  authUserId,
  sessionId,
  logger,
  'quality', // model group
);
```

### Invoking the Supervisor

```typescript
// Invoke with user message
const result = await supervisorGraph.invoke(
  {
    messages: [new HumanMessage('Create a CV for this job')],
    context: { authUserId, sessionId },
  },
  {
    configurable: {
      thread_id: sessionId, // For checkpointing
    },
  },
);
```

### Streaming Responses

```typescript
// Stream events from supervisor
for await (const event of supervisorGraph.streamEvents(
  {
    messages: [new HumanMessage('Create a CV')],
    context: { authUserId, sessionId },
  },
  {
    version: 'v2',
    configurable: { thread_id: sessionId },
  },
)) {
  if (event.event === 'on_chat_model_stream') {
    // Handle streaming tokens
    const chunk = event.data?.chunk;
    // Process chunk...
  }
}
```

## Performance Considerations

- **Token Usage**: ~500-1000 tokens per turn for intent analysis
- **Latency**: ~1-2 seconds for routing decisions
- **Checkpointing**: Adds minimal overhead (~50-100ms per turn)

## Testing Strategy

### Unit Tests
- Mock coordinator services
- Test routing logic
- Verify state management
- Test error handling

### Integration Tests
- Test with real coordinator services
- Verify end-to-end workflows
- Test checkpointing behavior
- Validate artifact management

## Dependencies

- DocumentCoordinator (Tier 2)
- ProfilingCoordinator (Tier 2)
- LlmProxyModule
- LangGraphCheckpointerService
- LoggerModule

## Files

- `supervisor-agent.service.ts` - Main service implementation
- `supervisor-agent.module.ts` - NestJS module definition
- `README.md` - This file
- `ARCHITECTURE.md` - Detailed architecture documentation

## Related Documentation

- [Supervisor Architecture](./ARCHITECTURE.md)
- [Document Coordinator](../coordinators/application-coordinator/README.md)
- [Profiling Coordinator](../coordinators/profiling-coordinator/README.md)
- [Hierarchical System Overview](../README.md)
