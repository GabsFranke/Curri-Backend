# Supervisor Agent (Tier 1)

The Supervisor Agent is the top-level orchestrator in the hierarchical multi-agent system. It analyzes user intent, routes requests to appropriate coordinators, and manages conversation context across the entire workflow.

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Graph Structure](#graph-structure)
- [Routing Mechanism](#routing-mechanism)
- [Handoff Behavior](#handoff-behavior)
- [Key Files](#key-files)
- [State Management](#state-management)
- [Common Workflows](#common-workflows)
- [Usage](#usage)
- [Testing](#testing)

## Overview

### Responsibilities

1. **Intent Analysis**: Understand what the user wants to accomplish
2. **Coordinator Selection**: Determine which coordinator(s) to invoke
3. **Workflow Orchestration**: Coordinate multi-step workflows across coordinators
4. **Conversation Management**: Maintain context with PostgreSQL checkpointing
5. **Clarification**: Ask clarifying questions when user intent is ambiguous

### Available Coordinators

The supervisor can route to three coordinators:

| Coordinator | Purpose | Specialists |
|------------|---------|-------------|
| **Application Coordinator** | CV and template operations | Job Analyst, Content Tailor, CV Assembler |
| **Profiling Coordinator** | Profile operations | Fact Extractor, Profile Curator, Profile Interviewer |
| **Design Coordinator** | Template design operations | Layout Engineer, Style Stylist |

### Model Configuration

- **Model Type**: Quality (GPT-4, Claude Sonnet)
- **Reason**: Better intent analysis and conversation quality
- **Streaming**: Enabled for real-time responses
- **Checkpointing**: PostgreSQL for conversation persistence

## Architecture

### High-Level Flow

```
┌─────────────────────────────────────────────────────────────┐
│                    SUPERVISOR AGENT                          │
│                                                               │
│  User Message → Router → Agent → Tools/Coordinators          │
│                   ↑                    ↓                      │
│                   └────────────────────┘                      │
│                                                               │
│  Coordinators:                                                │
│  • application_coordinator (CV/template ops)                  │
│  • profiling_coordinator (profile ops)                        │
│  • design_coordinator (template design)                       │
└─────────────────────────────────────────────────────────────┘
```

### Position in Hierarchy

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
│  Tools:                                                       │
│  • route_to (routing decisions)                               │
│  • todo_write (task management)                               │
│                                                               │
│  Coordinator Subgraphs:                                       │
│  • application_coordinator                                    │
│  • profiling_coordinator                                      │
│  • design_coordinator                                         │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                   TIER 2: COORDINATORS                       │
│                                                               │
│  ┌──────────────────────┐  ┌──────────────────────┐        │
│  │ ApplicationCoord     │  │ ProfilingCoord       │        │
│  │ • CV operations      │  │ • Profile operations │        │
│  │ • Template ops       │  │ • Resume import      │        │
│  └──────────────────────┘  └──────────────────────┘        │
│                                                               │
│  ┌──────────────────────┐                                   │
│  │ DesignCoord          │                                   │
│  │ • Template design    │                                   │
│  └──────────────────────┘                                   │
└─────────────────────────────────────────────────────────────┘
```

## Graph Structure

### Node Diagram

```mermaid
graph TB
    START([START]) --> EntryRouter{Entry Router}
    
    EntryRouter -->|active_agent = supervisor| Agent[Agent Node]
    EntryRouter -->|active_agent = coordinator| Coordinator[Active Coordinator]
    
    Agent -->|has tool calls| Tools[Tools Node]
    Agent -->|route_to called| CheckRouting{Check Routing}
    Agent -->|no routing| END([END])
    
    Tools -->|route_to called| CheckRouting
    Tools -->|no routing| Agent
    
    CheckRouting -->|application_coordinator| AppCoord[Application Coordinator]
    CheckRouting -->|profiling_coordinator| ProfCoord[Profiling Coordinator]
    CheckRouting -->|design_coordinator| DesignCoord[Design Coordinator]
    CheckRouting -->|__end__| END
    
    AppCoord -->|check active_agent| CoordExit{Coordinator Exit}
    ProfCoord -->|check active_agent| CoordExit
    DesignCoord -->|check active_agent| CoordExit
    
    CoordExit -->|still active| Coordinator
    CoordExit -->|switch coordinator| OtherCoord[Other Coordinator]
    CoordExit -->|hand back| Agent
    
    OtherCoord --> CoordExit
    
    style START fill:#90EE90
    style END fill:#FFB6C1
    style Agent fill:#87CEEB
    style Tools fill:#DDA0DD
    style AppCoord fill:#F0E68C
    style ProfCoord fill:#F0E68C
    style DesignCoord fill:#F0E68C
    style EntryRouter fill:#FFE4B5
    style CheckRouting fill:#FFE4B5
    style CoordExit fill:#FFE4B5
```

### Detailed Node Flow

```
┌─────────────────────────────────────────────────────────────┐
│                    SUPERVISOR GRAPH                          │
│                                                               │
│  ┌────────────┐                                              │
│  │   START    │                                              │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   ENTRY ROUTER (Conditional Edge)  │                     │
│  │                                     │                     │
│  │  Checks routing.active_agent:       │                     │
│  │  • 'supervisor' → agent             │                     │
│  │  • 'application_coordinator' → app  │                     │
│  │  • 'profiling_coordinator' → prof   │                     │
│  │  • 'design_coordinator' → design    │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   AGENT NODE                        │                     │
│  │                                     │                     │
│  │  • Receives user message            │                     │
│  │  • Invokes LLM with system prompt   │                     │
│  │  • LLM can call tools:              │                     │
│  │    - route_to (routing)             │                     │
│  │    - todo_write (task management)   │                     │
│  │  • Returns Command with updates     │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   CONDITIONAL EDGE                  │                     │
│  │                                     │                     │
│  │  Priority:                          │                     │
│  │  1. Tool calls? → tools             │                     │
│  │  2. routing.next_agent set?         │                     │
│  │     → route to target               │                     │
│  │  3. No routing → END                │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ├─────────────┬──────────────┬──────────────┐        │
│        ▼             ▼              ▼              ▼        │
│  ┌─────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐   │
│  │  TOOLS  │  │   APP    │  │   PROF   │  │  DESIGN  │   │
│  │  NODE   │  │  COORD   │  │  COORD   │  │  COORD   │   │
│  └─────────┘  └──────────┘  └──────────┘  └──────────┘   │
│        │             │              │              │        │
│        │             └──────────────┴──────────────┘        │
│        │                          │                          │
│        ▼                          ▼                          │
│  ┌────────────────────────────────────┐                     │
│  │   TOOLS CONDITIONAL EDGE            │                     │
│  │                                     │                     │
│  │  • route_to called? → route         │                     │
│  │  • No routing → agent               │                     │
│  └────────────────────────────────────┘                     │
│                                                               │
│  ┌────────────────────────────────────┐                     │
│  │   COORDINATOR EXIT (Conditional)    │                     │
│  │                                     │                     │
│  │  Checks routing.active_agent:       │                     │
│  │  • Still this coordinator → loop    │                     │
│  │  • Different coordinator → switch   │                     │
│  │  • 'supervisor' → agent             │                     │
│  └────────────────────────────────────┘                     │
└─────────────────────────────────────────────────────────────┘
```

## Routing Mechanism

### Tool-Based Routing

The supervisor uses the `route_to` tool for routing decisions:

```typescript
// LLM calls route_to tool
route_to({
  next: 'application_coordinator',
  reasoning: 'User wants to create a CV',
  user_facing_msg: 'I\'ll help you create a CV...',
  prompt: 'Focus on software engineering role',
});
```

### Routing Targets

| Target | Description | When to Use |
|--------|-------------|-------------|
| `application_coordinator` | CV and template operations | Create/edit CVs, analyze jobs |
| `profiling_coordinator` | Profile operations | Build profile, import resume |
| `design_coordinator` | Template design | Create/customize templates |
| `__end__` | End conversation turn | Task complete, waiting for user |

### Routing State

Routing decisions are stored in `state.routing`:

```typescript
{
  routing: {
    next_agent: 'application_coordinator',
    reasoning: 'User wants to create a CV',
    active_agent: 'application_coordinator', // Set after routing
    user_facing_msg: 'I\'ll help you create a CV...',
  }
}
```

## Handoff Behavior

### Handoff to Coordinator

When the supervisor routes to a coordinator:

1. **Agent Node**: LLM calls `route_to(next='application_coordinator')`
2. **Tools Node**: Executes `route_to`, sets `routing.next_agent`
3. **Conditional Edge**: Routes to `application_coordinator` node
4. **Coordinator**: Executes, sets `routing.active_agent = 'application_coordinator'`
5. **Next User Message**: Entry router sees `active_agent = 'application_coordinator'`
6. **Direct Routing**: Routes directly to coordinator (bypasses supervisor)

### Handoff Back to Supervisor

When a coordinator completes:

1. **Coordinator**: Calls `route_to(next='supervisor')` or routes to `__end__`
2. **Coordinator Exit**: Checks `routing.active_agent`
3. **If 'supervisor'**: Routes back to supervisor agent node
4. **Supervisor**: Regains control, can route to another coordinator or end

### State Tracking

```typescript
// Handoff to coordinator
{
  routing: {
    active_agent: 'application_coordinator', // Coordinator has control
    active_coordinator: 'application_coordinator',
  }
}

// Handoff back to supervisor
{
  routing: {
    active_agent: 'supervisor', // Supervisor has control
    active_coordinator: undefined,
  }
}
```

## Key Files

### Core Implementation

| File | Purpose | Key Exports |
|------|---------|-------------|
| `supervisor-agent.service.ts` | Main service implementation | `SupervisorAgentService`, `createSupervisorGraph()` |
| `supervisor-agent.module.ts` | NestJS module definition | `SupervisorAgentModule` |

### Utilities

| File | Purpose | Location |
|------|---------|----------|
| `agent-node.util.ts` | Executes agent node logic | `../utils/agent-node.util.ts` |
| `extract-tool-calls.util.ts` | Detects tool calls in messages | `../utils/extract-tool-calls.util.ts` |
| `create-tool-node.util.ts` | Creates tool execution node | `../specialists/shared/create-tool-node.util.ts` |

### Tools

| Tool | Purpose | Location |
|------|---------|----------|
| `RoutingTool` | Routing decisions | `../tools/routing.tool.ts` |
| `TodoWriteTool` | Task management | `../tools/todo-write.tool.ts` |

### Prompts

| File | Purpose | Location |
|------|---------|----------|
| `supervisor/config.ts` | Supervisor prompt configuration | `../prompts/supervisor/config.ts` |
| `supervisor/sections/` | Prompt sections (identity, capabilities, etc.) | `../prompts/supervisor/sections/` |
| `build-prompt.ts` | Builds complete prompt | `../prompts/build-prompt.ts` |

### Types

| File | Purpose | Location |
|------|---------|----------|
| `agent-state.ts` | State annotation and types | `../../types/agent-state.ts` |
| `hierarchy.types.ts` | Hierarchy-specific types | `../types/hierarchy.types.ts` |

### Services

| Service | Purpose | Location |
|---------|---------|----------|
| `LlmProxyService` | LLM model access | `src/llm-proxy/llm-proxy.service.ts` |
| `LangGraphCheckpointerService` | PostgreSQL checkpointing | `../../services/langgraph-checkpointer.service.ts` |
| `TodoService` | Task management | `src/task-management/services/todo.service.ts` |

## State Management

### State Annotation

The supervisor uses `AgentStateAnnotation`:

```typescript
{
  messages: BaseMessage[],           // Conversation history (concatenated)
  routing: {
    next_agent?: string,             // Next routing target
    reasoning?: string,              // Routing reasoning
    active_agent?: string,           // Currently active agent
    active_coordinator?: string,     // Currently active coordinator
    active_specialist?: string,      // Currently active specialist
    user_facing_msg?: string,        // Message for user
    delegate_sequence?: Array<...>,  // Specialist chaining
  },
  shared_artifacts: Record<string, unknown>, // Shared data (merged)
  context: {
    authUserId: string,
    sessionId: string,
    // ... other context
  },
}
```

### Checkpointing

The supervisor uses PostgreSQL checkpointing:

```typescript
// Checkpointer configuration
const checkpointer = await langGraphCheckpointerService.getCheckpointer();
const compiledGraph = workflow.compile({ checkpointer });

// Invoke with thread_id for persistence
const result = await supervisorGraph.invoke(
  { messages: [...], context: {...} },
  {
    configurable: {
      thread_id: sessionId, // Unique per conversation
    },
  },
);
```

**Benefits**:
- Conversation history persists across sessions
- Shared artifacts are preserved
- Handoff state is maintained
- Coordinator results are stored

## Common Workflows

### Single Coordinator Workflow

```
User: "Create a CV for this job"
  ↓
Entry Router (active_agent = 'supervisor')
  ↓
Agent Node (analyzes intent)
  ↓ route_to(application_coordinator)
  ↓
Tools Node (executes route_to)
  ↓
Conditional Edge (routes to application_coordinator)
  ↓
Application Coordinator (handles workflow)
  ↓ route_to(supervisor) or __end__
  ↓
Coordinator Exit (active_agent = 'supervisor')
  ↓
Agent Node (supervisor responds)
  ↓
END
```

### Multi-Coordinator Workflow

```
User: "Import my resume and create a CV"
  ↓
Agent Node (analyzes intent)
  ↓ route_to(profiling_coordinator)
  ↓
Profiling Coordinator (imports resume)
  ↓ route_to(supervisor)
  ↓
Agent Node (analyzes result)
  ↓ route_to(application_coordinator)
  ↓
Application Coordinator (creates CV)
  ↓ route_to(supervisor)
  ↓
Agent Node (supervisor responds)
  ↓
END
```

### Coordinator Handoff

```
User: "Create a CV"
  ↓
Agent Node
  ↓ route_to(application_coordinator)
  ↓ Sets active_agent = 'application_coordinator'
  ↓
Application Coordinator (working...)
  ↓ route_to(__end__) (stays active)
  ↓
User: "Add more details" (next turn)
  ↓
Entry Router (active_agent = 'application_coordinator')
  ↓ Routes directly to application_coordinator
  ↓
Application Coordinator (receives message directly)
  ↓ Continues work...
```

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
  'openai',  // optional provider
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

// Access results
const cvId = result.shared_artifacts?.cvId;
const finalMessages = result.messages;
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
    console.log(chunk.content);
  }
}
```

## Testing

### Unit Tests

```typescript
describe('SupervisorAgent', () => {
  it('should route to application coordinator', async () => {
    const graph = await createSupervisorGraph(
      mockSupervisorService,
      'user123',
      'session123',
      mockLogger,
    );
    
    const result = await graph.invoke({
      messages: [new HumanMessage('Create a CV')],
      context: { authUserId: 'user123', sessionId: 'session123' },
    });
    
    expect(result.routing.active_agent).toBe('application_coordinator');
  });
});
```

### Integration Tests

```typescript
describe('Supervisor Integration', () => {
  it('should orchestrate multi-coordinator workflow', async () => {
    const result = await supervisorGraph.invoke({
      messages: [new HumanMessage('Import resume and create CV')],
    }, {
      configurable: { thread_id: 'session123' },
    });
    
    expect(result.shared_artifacts.profileImported).toBe(true);
    expect(result.shared_artifacts.cvId).toBeDefined();
  });
});
```

## Performance Considerations

- **Token Usage**: ~500-1000 tokens per turn for intent analysis
- **Latency**: ~1-2 seconds for routing decisions
- **Checkpointing**: Adds ~50-100ms per turn (minimal impact)
- **Model**: Quality model for better intent analysis

## Related Documentation

- [Supervisor Architecture](./ARCHITECTURE.md) - Detailed architecture documentation
- [Handoff Behavior](../HANDOFF_BEHAVIOR.md) - Handoff mechanism details
- [Application Coordinator](../coordinators/application-coordinator/README.md)
- [Profiling Coordinator](../coordinators/profiling-coordinator/README.md)
- [Design Coordinator](../coordinators/design-coordinator/README.md)
- [Hierarchical System Overview](../README.md)
