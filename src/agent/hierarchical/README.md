# Hierarchical Multi-Agent Architecture

This directory contains the implementation of Curri's hierarchical multi-agent system, designed to handle complex CV and profile operations through a coordinated network of specialized AI agents using LangGraph's subgraph composition pattern.

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Directory Structure](#directory-structure)
- [Key Concepts](#key-concepts)
- [Tier Documentation](#tier-documentation)
- [Common Workflows](#common-workflows)
- [Usage](#usage)
- [Testing](#testing)
- [Performance Considerations](#performance-considerations)

## Architecture Overview

The system follows a 4-tier hierarchy where each tier delegates to the tier below through LangGraph subgraphs:

```
┌─────────────────────────────────────────────────────────────┐
│                     TIER 1: SUPERVISOR                       │
│                                                               │
│  SupervisorAgent - Top-level orchestrator                    │
│  • Analyzes user intent and routes to coordinators          │
│  • Manages conversation context with PostgreSQL checkpointing│
│  • Coordinates multi-coordinator workflows                  │
│  • Provides user-friendly responses                         │
│  • Tools: route_to, write_todo                              │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                   TIER 2: COORDINATORS                       │
│                                                               │
│  ApplicationCoordinator    ProfilingCoordinator              │
│  • CV/template workflows   • Profile CRUD workflows          │
│  • Multi-specialist tasks  • Resume import workflows         │
│  • Delegate sequences      • Interactive profile building    │
│                                                               │
│  DesignCoordinator                                            │
│  • Template design workflows                                  │
│  • Style customization                                        │
│                                                               │
│  Tools: route_to, write_todo                                  │
│  Checkpointing: Independent (task memory)                     │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    TIER 3: SPECIALISTS                       │
│                                                               │
│  Application Domain:        Profile Domain:                   │
│  • Job Analyst             • Fact Extractor                   │
│  • Content Tailor          • Profile Curator                  │
│  • CV Assembler            • Profile Interviewer              │
│                                                               │
│  Design Domain:                                               │
│  • Layout Engineer                                            │
│  • Style Stylist                                              │
│                                                               │
│  Tools: route_to (interactive only), domain tools             │
│  Checkpointing: None (stateless)                              │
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
└─────────────────────────────────────────────────────────────┘
```

## Directory Structure

```
hierarchical/
├── supervisor/                 # Tier 1: Top-level orchestrator
│   ├── supervisor-agent.service.ts
│   ├── supervisor-agent.module.ts
│   ├── README.md              # Complete supervisor documentation
│   └── ARCHITECTURE.md        # Detailed architecture
│
├── coordinators/               # Tier 2: Mid-level coordinators
│   ├── README.md              # Coordinator tier overview
│   ├── shared/
│   │   └── coordinator-graph-builder.ts  # Standardized builder
│   ├── application-coordinator/   # CV and template operations
│   │   ├── application-coordinator.service.ts
│   │   ├── application-coordinator.module.ts
│   │   └── README.md
│   ├── profiling-coordinator/  # Profile operations
│   │   ├── profiling-coordinator.service.ts
│   │   ├── profiling-coordinator.module.ts
│   │   └── README.md
│   └── design-coordinator/     # Template design operations
│       ├── design-coordinator.service.ts
│       └── design-coordinator.module.ts
│
├── specialists/                # Tier 3: Focused specialists
│   ├── README.md              # Specialist tier overview
│   ├── shared/
│   │   ├── specialist-graph-builder.ts  # Standardized builder
│   │   └── create-tool-node.util.ts     # Tool node creation
│   ├── application-domain/    # CV and job operations
│   │   ├── job-analyst/
│   │   ├── content-tailor/
│   │   └── cv-assembler/
│   ├── profile-domain/        # Profile operations
│   │   ├── fact-extractor/
│   │   ├── profile-curator/
│   │   └── profile-interviewer/
│   └── design-domain/         # Template design
│       ├── layout-engineer/
│       └── style-stylist/
│
├── tools/                      # Hierarchical tools
│   ├── routing.tool.ts        # Tool-based routing
│   ├── todo-write.tool.ts     # Task management
│   └── send-specialist-message.tool.ts
│
├── prompts/                    # Unified prompt system
│   ├── README.md              # Prompt system documentation
│   ├── build-prompt.ts        # Prompt builder
│   ├── config-registry.ts     # Agent configurations
│   ├── shared/                # Shared components
│   ├── supervisor/            # Supervisor prompts
│   ├── coordinators/          # Coordinator prompts
│   └── specialists/           # Specialist prompts
│
├── utils/                      # Utility functions
│   ├── agent-node.util.ts     # Agent node execution
│   ├── state-filter.util.ts   # State filtering
│   ├── extract-tool-calls.util.ts
│   └── artifact-management.util.ts
│
├── types/                      # Type definitions
│   ├── hierarchy.types.ts
│   └── index.ts
│
├── errors/                     # Custom error classes
│   ├── agent-execution.error.ts
│   ├── coordinator-execution.error.ts
│   └── specialist-execution.error.ts
│
├── README.md                   # This file
└── HANDOFF_BEHAVIOR.md        # Handoff mechanism details
```

## Key Concepts

### Tool-Based Routing

All agents use the `route_to` tool for routing decisions (not XML tags):

```typescript
// Agent calls route_to tool
route_to({
  next: 'application_coordinator',
  reasoning: 'User wants to create a CV',
  user_facing_msg: 'I\'ll help you create a CV...',
  prompt: 'Focus on software engineering role',
  delegate_sequence: [...], // Optional specialist chaining
  task_status: 'in_progress', // Optional task status
  completed_todos: ['1.1', '1.2'] // Optional auto-complete todos
});
```

**Benefits**:
- Type-safe routing with Zod validation
- Explicit routing decisions visible in tool calls
- Support for delegate sequences
- User-facing messages for better UX
- Auto-complete todos on routing
- Task status tracking

**Tool Execution**: The `route_to` tool returns a JSON string that is parsed by the tool node to extract routing information and update `state.routing`.

### Deferred Routing Pattern

When an agent calls `route_to` alongside other tools, the system uses deferred routing:

**Flow**:
1. Tool node detects `route_to` + other tools
2. Executes regular tools first
3. Checks for errors:
   - **If errors**: Cancels routing, returns detailed errors to agent
   - **If success**: Executes `route_to` and proceeds with routing
4. Merges results and routes

**Benefits**:
- Ensures all work is completed before routing
- Gives agent chance to retry failed tools
- Maintains data consistency
- Prevents routing away with incomplete work

### Hierarchical Delegation

Each tier delegates to the tier below using LangGraph's subgraph composition:
- **Supervisor** → Coordinators (as subgraph nodes, routing via `route_to` tool)
- **Coordinators** → Specialists (as subgraph nodes, routing via `route_to` tool)
- **Specialists** → Domain Tools (via tool binding and tool calls)

### State Management

- **Supervisor**: PostgreSQL checkpointing for conversation persistence
- **Coordinators**: Independent checkpointing for task memory
- **Specialists**: Stateless, no checkpointing (performance)
- **Shared Artifacts**: Passed up the hierarchy via `shared_artifacts` field
- **Specialist Messages**: Agent-to-agent communication via `specialist_messages` field

**State Reducers**:
- `messages`: Deduplicates by ID, concatenates
- `routing`: Merges partial updates
- `shared_artifacts`: Merges artifacts
- `specialist_messages`: Deduplicates by ID, concatenates
- `trackedToolCalls`: Concatenates action records

**Why Separate Annotations**: Each tier (Supervisor, Coordinator, Specialist) has its own state annotation instance to ensure LangGraph properly invokes reducers when merging subgraph updates.

### Message Filtering

The system uses aggressive message filtering to prevent context pollution between tiers:

**Input Filtering (Coordinator → Specialist)**:
- Removes all ToolMessages
- Removes all AIMessages with tool_calls
- Keeps HumanMessages only
- Result: Specialist sees clean user input without coordinator's internal tool usage

**Output Filtering (Specialist → Coordinator)**:
- Removes all ToolMessages
- Removes all AIMessages with tool_calls
- Removes all HumanMessages (coordinator already has them)
- Removes SystemMessages with `is_context_message` flag
- Keeps AIMessages without tool_calls only
- Tracks tool usage in `trackedToolCalls` for coordinator visibility

**Benefits**:
- Prevents specialists from learning about other specialists
- Reduces token usage by removing redundant messages
- Prevents infinite loops from re-processing user messages
- Keeps context focused on relevant information

See [utils/state-filter.util.ts](./utils/state-filter.util.ts) for implementation.



### Routing Behavior

**How Routing Works**:

1. **Normal Routing** (no interrupt):
   - Agent calls `route_to` tool → sets `state.routing.next_agent`
   - Conditional edge checks `state.routing.next_agent` → routes to target
   - Target executes and returns
   - Next user message → starts from supervisor's entry router

2. **Interactive Routing** (with interrupt):
   - Coordinator/specialist routes to `wait_for_user`
   - `wait_for_user` node calls `interrupt()` → pauses graph and saves checkpoint
   - User sends new message
   - Graph checks for pending interrupts using `getState({ thread_id: sessionId })`
   - If interrupted, resumes with `Command({ resume: userMessage })`
   - **Graph continues from where it left off** (coordinator/specialist maintains control)

**Checkpointing**:
- Supervisor uses PostgreSQL checkpointing with `thread_id: sessionId`
- Coordinators use independent checkpointing
- When `interrupt()` is called, state is saved to checkpoint
- When user responds, graph resumes from the same checkpoint
- This enables coordinators/specialists to maintain control across user turns

**Entry Router Logic**:
- Checks `state.routing.active_agent` (defaults to 'supervisor')
- Routes to active agent if set, otherwise routes to supervisor agent node
- **Note**: `active_agent` is used for explicit handoff (not currently implemented)
- **Interactive handoff** works through checkpointing + `interrupt()` mechanism

See [HANDOFF_BEHAVIOR.md](./HANDOFF_BEHAVIOR.md) for detailed explanation.

### Delegate Sequences

Coordinators can chain specialists without round-trips:

```typescript
route_to({
  next: 'fact_extractor',
  delegate_sequence: [
    { agent: 'fact_extractor', prompt: 'Extract facts' },
    { agent: 'profile_curator', prompt: 'Store in database' }
  ]
});
```

**Benefits**:
- Reduces coordinator LLM calls by 50-70%
- Faster execution for known patterns
- Lower token usage

### Interactive Specialists

Specialists can be configured as interactive:

```typescript
buildSpecialistGraph({
  specialistName: 'profile_interviewer',
  interactive: true, // Can wait for user input
  // ...
});
```

**Features**:
- Can pause for user input via `wait_for_user` node
- Uses `interrupt()` for human-in-the-loop
- Must explicitly route to `__end__` to complete

### Unified Prompt System

All agents use XML-based prompts with modular composition:

```xml
<identity>...</identity>
<capabilities>...</capabilities>
<constraints>...</constraints>
<context>...</context>
<workflow>...</workflow>
<tool_usage>...</tool_usage>
<output_format>...</output_format>
<examples>...</examples>
```

**Composition Levels**:
1. **Shared** - Used by all agents
2. **Tier-specific** - Used by all agents in a tier
3. **Agent-specific** - Unique to one agent

**Dynamic Injection**: System prompts are dynamically composed in `buildAgentMessages` with:
- Working context (user context, specialist messages, tool summary)
- Routing context (task_status, completed_todos, reasoning, prompt)
- Todo section (filtered by agent tier)
- Conversation history

**Gemini Requirement**: All system content is merged into a SINGLE SystemMessage at the start.

See [prompts/README.md](./prompts/README.md) for details.

### Error Handling

Custom error classes for each tier:
- `AgentExecutionError` - Generic agent errors
- `CoordinatorExecutionError` - Coordinator-specific errors
- `SpecialistExecutionError` - Specialist-specific errors

All errors include user-friendly messages and detailed context for logging.

**Fallback Handling**: The system automatically handles quota errors by falling back to alternative LLM providers:
1. Detects quota errors (ThrottlingException, rate_limit_exceeded, etc.)
2. Checks if fallback LLM is available
3. Emits `FALLBACK_ACTIVE` event (UI notification)
4. Retries with fallback LLM
5. Emits `FALLBACK_SUCCESS` event on success

**Deferred Routing Error Handling**: When tools fail during deferred routing, the system cancels routing and returns detailed errors to the agent for retry.

## Tier Documentation

### Tier 1: Supervisor

**Documentation**: [supervisor/README.md](./supervisor/README.md)

**Key Features**:
- Intent analysis and coordinator selection
- PostgreSQL checkpointing for conversation persistence
- Multi-coordinator workflow orchestration
- Handoff mechanism for coordinator control

**Tools**: `route_to`, `write_todo`

### Tier 2: Coordinators

**Documentation**: [coordinators/README.md](./coordinators/README.md)

**Available Coordinators**:
- **Application Coordinator**: CV and template operations
- **Profiling Coordinator**: Profile operations
- **Design Coordinator**: Template design operations

**Key Features**:
- Workflow planning and specialist delegation
- Delegate sequences for specialist chaining
- Independent checkpointing for task memory
- Interactive workflow support

**Tools**: `route_to`, `write_todo`

### Tier 3: Specialists

**Documentation**: [specialists/README.md](./specialists/README.md)

**Specialist Domains**:
- **Application Domain**: Job Analyst, Content Tailor, CV Assembler
- **Profile Domain**: Fact Extractor, Profile Curator, Profile Interviewer
- **Design Domain**: Layout Engineer, Style Stylist

**Key Features**:
- Focused task execution using domain tools
- Interactive vs non-interactive modes
- Stateless for performance
- Quality model for content generation

**Tools**: Domain-specific tools (50+ total)

### Tier 4: Domain Tools

**Location**: `../../tools/`

**Tool Categories**:
- CV Writer Tools (50+ tools)
- Template Designer Tools (13 tools)
- Profile Builder Tools (5 tools)
- Profile State Tools (17 tools)
- Profile Importer Tools

## Common Workflows

### Simple CV Creation

```
User: "Create a CV for this job"
  ↓
Supervisor (analyzes intent)
  ↓ route_to(application_coordinator)
  ↓
Application Coordinator (plans workflow)
  ↓ route_to(job_analyst)
  ↓
Job Analyst (analyzes job description)
  ↓ Returns requirements
  ↓
Application Coordinator
  ↓ route_to(content_tailor)
  ↓
Content Tailor (tailors content)
  ↓ Returns tailored content
  ↓
Application Coordinator
  ↓ route_to(cv_assembler)
  ↓
CV Assembler (assembles CV)
  ↓ Returns cvId
  ↓
Application Coordinator
  ↓ route_to(supervisor)
  ↓
Supervisor responds to user
```

### Multi-Coordinator Workflow

```
User: "Import my resume and create a CV"
  ↓
Supervisor
  ↓ route_to(profiling_coordinator)
  ↓
Profiling Coordinator → Profile Interviewer → Fact Extractor → Profile Curator
  ↓ route_to(supervisor)
  ↓
Supervisor (analyzes result)
  ↓ route_to(application_coordinator)
  ↓
Application Coordinator → Job Analyst → Content Tailor → CV Assembler
  ↓ route_to(supervisor)
  ↓
Supervisor responds to user
```

### Delegate Sequence Workflow

```
Profiling Coordinator
  ↓ route_to(fact_extractor, delegate_sequence: [
  ↓   { agent: 'fact_extractor' },
  ↓   { agent: 'profile_curator' }
  ↓ ])
  ↓
Fact Extractor (executes)
  ↓ Returns to sequence_router
  ↓
Sequence Router (pops next from sequence)
  ↓ Routes to profile_curator
  ↓
Profile Curator (executes)
  ↓ Returns to coordinator
  ↓
Coordinator (reviews results)
```

### Interactive Workflow

```
Profiling Coordinator
  ↓ route_to(profile_interviewer)
  ↓
Profile Interviewer
  ↓ "Tell me about your most recent job"
  ↓ route_to(wait_for_user)
  ↓
[User responds]
  ↓
Profile Interviewer (receives input directly)
  ↓ Continues conversation...
  ↓ route_to(__end__)
  ↓
Returns to Coordinator
```

## Usage

### Creating a Supervisor Graph

```typescript
import { createSupervisorGraph } from './supervisor/supervisor-agent.service';

// Create supervisor graph with checkpointing
const supervisorGraph = await createSupervisorGraph(
  supervisorService,
  authUserId,
  sessionId,
  logger,
  'quality', // model group
  'openai',  // optional provider
);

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

### Streaming Events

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
    // Handle streaming tokens from any tier
    const chunk = event.data?.chunk;
    console.log(chunk.content);
  }
}
```

### Accessing Shared Artifacts

```typescript
// After workflow completion
const finalState = await supervisorGraph.invoke(...);

// Access artifacts created during workflow
const cvId = finalState.shared_artifacts?.cvId;
const templateId = finalState.shared_artifacts?.templateId;
const profileData = finalState.shared_artifacts?.profileData;
```

### Exporting Agent Prompts

```bash
# Export a specific agent's prompt
npm run export-prompt supervisor
npm run export-prompt application_coordinator
npm run export-prompt content_tailor_specialist

# List all available agents
npm run export-prompt -- --list

# Export all agent prompts
npm run export-prompt -- --all
```

## Testing

### Unit Tests

```bash
# Run all hierarchical agent tests
npm test -- hierarchical

# Run specific tier tests
npm test -- hierarchical/supervisor
npm test -- hierarchical/coordinators
npm test -- hierarchical/specialists
```

### Integration Tests

```bash
# Run specific component tests
npm test -- hierarchical/coordinators/application-coordinator
npm test -- hierarchical/specialists/application-domain/content-tailor
```

### End-to-End Tests

```bash
# Run multi-coordinator workflow tests
npm test -- hierarchical/__tests__/multi-coordinator-e2e
```

## Performance Considerations

### Token Usage

| Tier | Tokens per Turn | Purpose |
|------|----------------|---------|
| Supervisor | 500-1000 | Intent analysis, routing |
| Coordinator | 300-500 | Workflow planning, routing |
| Specialist | 1000-3000 | Content generation, tool execution |
| **Total** | **2000-5000** | **Complete workflow** |

### Latency

| Workflow Type | Expected Latency | Factors |
|--------------|------------------|---------|
| Simple (1 specialist) | 2-5 seconds | LLM latency + tool execution |
| Medium (2-3 specialists) | 5-10 seconds | Multiple specialist invocations |
| Complex (multi-coordinator) | 10-20 seconds | Cross-coordinator orchestration |
| Interactive | Variable | Includes user wait time |

### Optimization Strategies

1. **Delegate Sequences**: Chain specialists without coordinator round-trips (saves 2+ LLM calls)
2. **Non-Interactive Specialists**: Auto-complete when possible (saves 1 LLM call per specialist)
3. **Fast Model for Coordinators**: Use GPT-3.5/Gemini Flash for routing (lower cost, faster)
4. **No Checkpointing for Specialists**: Stateless for faster execution

## Related Documentation

- [Supervisor Documentation](./supervisor/README.md) - Tier 1 details
- [Coordinator Documentation](./coordinators/README.md) - Tier 2 details
- [Specialist Documentation](./specialists/README.md) - Tier 3 details
- [Handoff Behavior](./HANDOFF_BEHAVIOR.md) - Handoff mechanism
- [Prompt System](./prompts/README.md) - Unified prompt system
- [Supervisor Architecture](./supervisor/ARCHITECTURE.md) - Detailed supervisor architecture

## Contributing

When adding new agents:

1. **Choose the appropriate tier** (coordinator or specialist)
2. **Use the graph builders** (`buildCoordinatorGraph` or `buildSpecialistGraph`)
3. **Create prompt configuration** in `prompts/` directory
4. **Register in prompt system** (`prompts/config-registry.ts`)
5. **Add tests** for the new agent
6. **Update documentation** in the tier's README

## Questions?

For questions about the architecture:

1. Check the tier-specific README files
2. Review actual implementation code
3. Export prompts: `npm run export-prompt <agent_name>`
4. Check integration tests for usage patterns
5. Ask the team in the development channel
