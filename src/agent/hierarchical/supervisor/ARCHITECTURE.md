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
│  Coordinator Subgraphs:                                       │
│  • application_coordinator                                       │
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

The supervisor uses LangGraph's subgraph composition with XML-based routing:

```
┌─────────┐
│  START  │
└────┬────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│                   ROUTER NODE                            │
│                                                           │
│  • Checks active_agent for handoff state                │
│  • Routes to active coordinator if handoff exists        │
│  • Otherwise routes to supervisor agent node             │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│                    AGENT NODE                            │
│                                                           │
│  • Receives user message                                 │
│  • Builds messages with system prompt                    │
│  • Invokes streaming LLM                                 │
│  • LLM analyzes intent and returns response with         │
│    optional XML routing tags                             │
│  • Parses routing decision from XML tags                 │
│  • Returns Command object with routing                   │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│              CONDITIONAL EDGE                            │
│                                                           │
│  Routes based on next_agent in state:                     │
│  • application_coordinator                                  │
│  • profiling_coordinator                                 │
│  • END (conversation continues)                          │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│              COORDINATOR SUBGRAPHS                       │
│                                                           │
│  • Coordinator executes as subgraph node                 │
│  • Coordinator has its own agent loop                    │
│  • Coordinator routes to specialist subgraphs            │
│  • Coordinator returns to supervisor agent node          │
└─────────────────────────────────────────────────────────┘
     │
     ▼
┌─────────────────────────────────────────────────────────┐
│                    AGENT NODE                            │
│                                                           │
│  • Receives coordinator results                          │
│  • LLM processes results                                 │
│  • Decides next action:                                  │
│    - Route to another coordinator (multi-step)           │
│    - Route to END (workflow complete)                    │
└─────────────────────────────────────────────────────────┘
     │
     ▼
   (loop back to conditional edge)
```

## XML-Based Routing

The supervisor uses XML tags in LLM responses for routing decisions:

### Routing Format
```xml
<routing>
  <next>coordinator_name</next>
  <reasoning>brief explanation</reasoning>
</routing>
```

### Valid Routing Targets
- `application_coordinator` - For CV/template operations
- `profiling_coordinator` - For profile operations
- `__end__` - When task is complete or waiting for user input

### Routing Parser
The `parseRoutingFromResponse()` utility extracts routing decisions:
```typescript
const routingDecision = parseRoutingFromResponse(fullResponse);
// Returns: { next: 'application_coordinator', reasoning: '...' } or null
```

### User-Facing Message
The `stripRoutingTags()` utility removes XML tags from user messages:
```typescript
const userMessage = stripRoutingTags(fullResponse);
// Returns: Clean message without <routing> tags
```

## Command Objects

The supervisor uses Command objects to update state and control routing:

```typescript
return new Command({
  goto: nextNode, // 'application_coordinator', 'profiling_coordinator', or END
  update: {
    messages: [new AIMessage(userMessage)], // Clean user-facing message
    active_agent: routingDecision.next !== '__end__' 
      ? routingDecision.next 
      : 'supervisor',
    active_coordinator: routingDecision.next !== '__end__' 
      ? routingDecision.next 
      : undefined,
    next_agent: nextNode, // Stored for conditional edge
    agent_reasoning: routingDecision.reasoning, // Internal reasoning
  },
});
```

## Handoff Behavior

The supervisor implements a handoff mechanism for coordinator control:

### Handoff to Coordinator
When the supervisor routes to a coordinator:
1. Sets `active_agent` to coordinator name
2. Sets `active_coordinator` to coordinator name
3. Router node checks `active_agent` on next user message
4. Routes directly to coordinator, bypassing supervisor

### Handoff Back to Supervisor
When a coordinator completes:
1. Coordinator routes to `__end__`
2. Sets `active_agent` back to 'supervisor'
3. Clears `active_coordinator`
4. Returns to supervisor agent node
5. Supervisor regains control of conversation

### State Tracking
```typescript
{
  active_agent: 'application_coordinator', // Currently active agent
  active_coordinator: 'application_coordinator', // Currently active coordinator
  active_specialist: undefined, // Set by coordinator when specialist is active
}
```

## State Flow

### Initial State (from user)
```typescript
{
  messages: [HumanMessage("Create a CV for this job")],
  context: { authUserId, sessionId },
  shared_artifacts: {},
  active_agent: 'supervisor',
}
```

### After Agent Node (supervisor routes to coordinator)
```typescript
{
  messages: [
    HumanMessage("Create a CV for this job"),
    AIMessage("I'll help you create a CV! Let me gather your profile information first.")
  ],
  context: { authUserId, sessionId },
  shared_artifacts: {},
  active_agent: 'application_coordinator', // Handoff to coordinator
  active_coordinator: 'application_coordinator',
  next_agent: 'application_coordinator',
  agent_reasoning: 'Need to create CV using profile data',
}
```

### After Coordinator Completes
```typescript
{
  messages: [
    HumanMessage("Create a CV for this job"),
    AIMessage("I'll help you create a CV..."),
    AIMessage("CV created successfully with ID: cv-123") // From coordinator
  ],
  context: { authUserId, sessionId },
  shared_artifacts: {
    cvId: "cv-123",
  },
  active_agent: 'supervisor', // Handoff back to supervisor
  active_coordinator: undefined,
}
```

### After Supervisor Final Response
```typescript
{
  messages: [
    HumanMessage("Create a CV for this job"),
    AIMessage("I'll help you create a CV..."),
    AIMessage("CV created successfully with ID: cv-123"),
    AIMessage("Your CV is ready! I've created a tailored CV for the software engineer role.")
  ],
  context: { authUserId, sessionId },
  shared_artifacts: {
    cvId: "cv-123",
  },
  active_agent: 'supervisor',
}
```

## Coordinator Subgraph Invocation

Coordinators are added as subgraph nodes directly in the supervisor graph:

```typescript
const workflow = new StateGraph(AgentStateAnnotation)
  .addNode('router', routerNode)
  .addNode('agent', agentNode)
  .addNode('application_coordinator', applicationCoordinatorGraph) // Subgraph
  .addNode('profiling_coordinator', profilingCoordinatorGraph) // Subgraph
  .addEdge(START, 'router')
  .addConditionalEdges('router', routerLogic)
  .addConditionalEdges('agent', routingLogic)
  .addEdge('application_coordinator', 'agent') // Return to agent
  .addEdge('profiling_coordinator', 'agent'); // Return to agent
```

### Subgraph Execution
1. Supervisor routes to coordinator node
2. Coordinator subgraph executes completely
3. Coordinator returns final state
4. State is merged with supervisor state
5. Execution returns to supervisor agent node

### State Merging
- Messages are appended (reducer: append)
- Shared artifacts are merged (reducer: merge)
- Active agent fields are updated
- Coordinator results are preserved

## Multi-Coordinator Workflows

Example: "Import my resume and create a CV"

```
User Message: "Import my resume and create a CV"
    ↓
Supervisor Agent (analyzes intent)
    ↓
Routes to: profiling_coordinator
    ↓
Profiling Coordinator (plans workflow)
    ↓
Routes to: profile_import_specialist
    ↓
Profile Import Specialist (imports resume)
    ↓
Returns to: Profiling Coordinator
    ↓
Profiling Coordinator routes to: __end__
    ↓
Returns to: Supervisor Agent
    ↓
Supervisor Agent (analyzes import result)
    ↓
Routes to: application_coordinator
    ↓
Document Coordinator (plans workflow)
    ↓
Routes to: cv_content_specialist
    ↓
CV Content Specialist (generates CV)
    ↓
Returns to: Document Coordinator
    ↓
Document Coordinator routes to: __end__
    ↓
Returns to: Supervisor Agent
    ↓
Supervisor provides final response to user
```

## Checkpointing

The supervisor uses PostgreSQL checkpointing for conversation persistence:

### Checkpointer Configuration
```typescript
const checkpointer = await langGraphCheckpointerService.getCheckpointer();
const compiledGraph = workflow.compile({ checkpointer });
```

### Thread ID
Each conversation session has a unique thread ID:
```typescript
const result = await supervisorGraph.invoke(
  { messages: [...], context: {...} },
  {
    configurable: {
      thread_id: sessionId, // Unique per conversation
    },
  },
);
```

### State Persistence
- Conversation history persists across invocations
- Shared artifacts are preserved
- Handoff state is maintained
- Coordinator results are stored

### Checkpointing Hierarchy
- **Supervisor**: PostgreSQL checkpointing (conversation state)
- **Coordinators**: Independent checkpointing (task memory)
- **Specialists**: No checkpointing (stateless)

## Error Handling

### Routing Validation
```typescript
if (!isValidRoutingDecision(routingDecision, allowedNodes)) {
  logger.warn(`Invalid routing decision: ${routingDecision.next}`);
  return new Command({
    goto: END,
    update: {
      messages: [new AIMessage(userMessage)],
      next_agent: END,
    },
  });
}
```

### Coordinator Failure
If a coordinator fails:
1. Error is caught in coordinator subgraph
2. Error message is returned in state
3. Supervisor receives error state
4. Supervisor can explain issue to user or try alternative

### Graceful Degradation
- Coordinator errors don't crash supervisor
- Supervisor can continue conversation
- User receives helpful error messages
- Partial results preserved in shared_artifacts

## Streaming

The supervisor supports streaming responses:

### Streaming LLM
```typescript
const streamingLlm = llmProxyService.getChatModel(
  modelGroup,
  provider,
  { streaming: true }
);
```

### Stream Events
```typescript
for await (const event of supervisorGraph.streamEvents(
  { messages: [...], context: {...} },
  {
    version: 'v2',
    configurable: { thread_id: sessionId },
  },
)) {
  if (event.event === 'on_chat_model_stream') {
    // Handle streaming tokens from supervisor or coordinators
    const chunk = event.data?.chunk;
    // Process chunk...
  }
}
```

### Streaming Hierarchy
- Supervisor streams its responses
- Coordinators stream their responses
- Specialists stream their responses
- All streams are captured by `streamEvents()`

## Performance Considerations

### Model Selection
- **Supervisor**: Quality model for better intent analysis and conversation
- **Coordinators**: Fast model for efficient routing decisions
- **Specialists**: Quality model for content operations

### Token Usage
- Supervisor: ~500-1000 tokens per turn (intent analysis + routing)
- Coordinators: ~300-500 tokens per turn (workflow planning + routing)
- Specialists: ~1000-3000 tokens per turn (actual work)
- Total: ~2000-5000 tokens per simple workflow

### Latency
- Simple workflows: 2-5 seconds
- Complex workflows: 5-15 seconds
- Multi-coordinator workflows: 10-20 seconds

### Checkpointing Overhead
- PostgreSQL checkpointing: ~50-100ms per turn
- Minimal impact on user experience
- Enables conversation persistence

## Monitoring

### Metrics to Track
- Supervisor invocations per user
- Coordinator selection distribution
- Multi-coordinator workflow frequency
- Average workflow completion time
- Error rates by coordinator
- Token usage per tier
- Handoff frequency and duration

### Logging
```typescript
// Supervisor logs
logger.debug('Entry point router - active_agent: supervisor');
logger.debug('Supervisor Agent node - processing N messages');
logger.debug('Supervisor routing decision - next: application_coordinator');
logger.debug('Routing to: application_coordinator');
logger.debug('Coordinator returned to supervisor');
logger.debug('Routing to END - workflow complete');
```

### Hierarchy Tracking
The system tracks execution through all tiers:
- `active_agent` - Currently active agent
- `active_coordinator` - Currently active coordinator
- `active_specialist` - Currently active specialist
- `agent_reasoning` - Internal reasoning for routing decisions

## Integration Points

### AgentStreamingService
The supervisor integrates with the agent streaming service:

```typescript
// Create supervisor graph
const supervisorGraph = await createSupervisorGraph(
  supervisorService,
  authUserId,
  sessionId,
  logger,
  'quality',
);

// Stream events
for await (const event of supervisorGraph.streamEvents(...)) {
  // Handle events from all tiers
  // Track hierarchy
  // Extract token usage
}
```

### AgentRouter
The agent router can route to the supervisor:

```typescript
if (shouldUseHierarchicalAgent(userId)) {
  return createSupervisorGraph(
    supervisorService,
    userId,
    sessionId,
    logger,
  );
} else {
  return legacyAgentRouter.getRoute(messages);
}
```

## Future Enhancements

1. **Parallel Coordinator Invocation**: Execute independent coordinators in parallel
2. **Dynamic Coordinator Selection**: Add/remove coordinators based on user needs
3. **Coordinator Caching**: Cache coordinator results for similar requests
4. **Advanced Routing**: Use structured output for routing decisions
5. **Workflow Templates**: Pre-defined multi-coordinator workflows
6. **Performance Optimization**: Reduce token usage and latency
7. **Enhanced Monitoring**: Real-time dashboard for hierarchy tracking
