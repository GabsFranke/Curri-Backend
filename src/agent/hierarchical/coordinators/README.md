# Coordinator Agents (Tier 2)

Coordinator agents are mid-level orchestrators that plan workflows and delegate to specialist agents. They bridge the gap between high-level intent (from the Supervisor) and specific task execution (by Specialists).

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Graph Structure](#graph-structure)
- [Available Coordinators](#available-coordinators)
- [Routing Mechanism](#routing-mechanism)
- [Delegate Sequences](#delegate-sequences)
- [Key Files](#key-files)
- [State Management](#state-management)
- [Common Workflows](#common-workflows)
- [Usage](#usage)
- [Testing](#testing)

## Overview

### Responsibilities

1. **Workflow Planning**: Break down high-level tasks into specialist operations
2. **Specialist Delegation**: Route to appropriate specialist agents
3. **Task Tracking**: Create and manage todos for workflow steps
4. **Sequence Orchestration**: Chain specialists using delegate sequences
5. **Result Aggregation**: Collect and summarize specialist results

### Coordinator Types

| Coordinator | Domain | Specialists | Use Cases |
|------------|--------|-------------|-----------|
| **Application Coordinator** | CV & Templates | Job Analyst, Content Tailor, CV Assembler | Create CVs, analyze jobs, tailor content |
| **Profiling Coordinator** | Profile Data | Fact Extractor, Profile Curator, Profile Interviewer | Build profiles, import resumes, extract facts |
| **Design Coordinator** | Template Design | Layout Engineer, Style Stylist | Create templates, customize styling |

### Model Configuration

- **Model Type**: Fast (GPT-3.5 Turbo, Gemini Flash)
- **Reason**: Efficient routing decisions, lower cost
- **Streaming**: Enabled for real-time responses
- **Checkpointing**: Independent checkpointer for task memory

## Architecture

### Position in Hierarchy

```
┌─────────────────────────────────────────────────────────────┐
│                     TIER 1: SUPERVISOR                       │
│                                                               │
│  Routes to coordinators based on user intent                 │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                   TIER 2: COORDINATORS                       │
│                                                               │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         Coordinator (coordinator.service)            │  │
│  │                                                        │  │
│  │  • Plans workflow steps                               │  │
│  │  • Routes to specialist subgraphs                     │  │
│  │  • Manages delegate sequences                         │  │
│  │  • Tracks tasks with todos                            │  │
│  │  • Aggregates specialist results                      │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                               │
│  Tools:                                                       │
│  • route_to (routing decisions)                               │
│  • todo_write (task management)                               │
│                                                               │
│  Specialist Subgraphs (3-4 per coordinator):                  │
│  • Domain-specific specialists                                │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    TIER 3: SPECIALISTS                       │
│                                                               │
│  Execute specific tasks using domain tools                    │
└─────────────────────────────────────────────────────────────┘
```

## Graph Structure

### Node Diagram

```mermaid
graph TB
    START([START]) --> EntryRouter{Entry Router}
    
    EntryRouter -->|no active specialist| Agent[Agent Node]
    EntryRouter -->|active specialist| ActiveSpec[Active Specialist]
    
    Agent -->|has tool calls| Tools[Tools Node]
    Agent -->|route_to called| CheckRouting{Check Routing}
    Agent -->|no routing| END([END])
    
    Tools -->|route_to called| CheckRouting
    Tools -->|no routing| Agent
    
    CheckRouting -->|specialist_a| SpecA[Specialist A]
    CheckRouting -->|specialist_b| SpecB[Specialist B]
    CheckRouting -->|specialist_c| SpecC[Specialist C]
    CheckRouting -->|wait_for_user| WaitUser[Wait for User]
    CheckRouting -->|__end__| END
    
    SpecA --> SeqRouter{Sequence Router}
    SpecB --> SeqRouter
    SpecC --> SeqRouter
    ActiveSpec --> SeqRouter
    
    SeqRouter -->|has delegate sequence| NextInSeq[Next in Sequence]
    SeqRouter -->|sequence complete| Agent
    
    NextInSeq --> SpecA
    NextInSeq --> SpecB
    NextInSeq --> SpecC
    
    WaitUser -->|user responds| Agent
    
    style START fill:#90EE90
    style END fill:#FFB6C1
    style Agent fill:#87CEEB
    style Tools fill:#DDA0DD
    style SpecA fill:#F0E68C
    style SpecB fill:#F0E68C
    style SpecC fill:#F0E68C
    style WaitUser fill:#FFE4E1
    style EntryRouter fill:#FFE4B5
    style CheckRouting fill:#FFE4B5
    style SeqRouter fill:#FFE4B5
```

### Detailed Node Flow

```
┌─────────────────────────────────────────────────────────────┐
│                    COORDINATOR GRAPH                         │
│                                                               │
│  ┌────────────┐                                              │
│  │   START    │                                              │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   ENTRY ROUTER (Conditional Edge)  │                     │
│  │                                     │                     │
│  │  Checks routing.active_specialist:  │                     │
│  │  • undefined → agent                │                     │
│  │  • specialist_name → that specialist│                     │
│  │                                     │                     │
│  │  Purpose: Direct routing for        │                     │
│  │  interactive specialists waiting    │                     │
│  │  for user input                     │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   AGENT NODE                        │                     │
│  │                                     │                     │
│  │  • Receives message from supervisor │                     │
│  │    or specialist                    │                     │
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
│        ├──────┬──────┬──────┬──────┐                        │
│        ▼      ▼      ▼      ▼      ▼                        │
│  ┌────────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐                   │
│  │ TOOLS  │ │SP-A│ │SP-B│ │SP-C│ │WAIT│                   │
│  └────────┘ └────┘ └────┘ └────┘ └────┘                   │
│        │      │      │      │      │                        │
│        │      └──────┴──────┴──────┘                        │
│        │             │                                       │
│        ▼             ▼                                       │
│  ┌────────────────────────────────────┐                     │
│  │   SEQUENCE ROUTER NODE              │                     │
│  │                                     │                     │
│  │  Checks routing.delegate_sequence:  │                     │
│  │  • Has sequence? → pop next         │                     │
│  │    specialist and route             │                     │
│  │  • Sequence complete? → agent       │                     │
│  │                                     │                     │
│  │  Purpose: Chain specialists without │                     │
│  │  coordinator round-trips            │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   SEQUENCE CONDITIONAL EDGE         │                     │
│  │                                     │                     │
│  │  • routing.next_agent set?          │                     │
│  │    → route to specialist            │                     │
│  │  • No routing → agent               │                     │
│  └────────────────────────────────────┘                     │
│                                                               │
│  ┌────────────────────────────────────┐                     │
│  │   WAIT_FOR_USER NODE                │                     │
│  │                                     │                     │
│  │  • Calls interrupt() to pause       │                     │
│  │  • Waits for user input             │                     │
│  │  • Resumes with HumanMessage        │                     │
│  │  • Routes back to agent             │                     │
│  └────────────────────────────────────┘                     │
└─────────────────────────────────────────────────────────────┘
```

## Available Coordinators

### Application Coordinator

**Purpose**: Orchestrates CV and template operations

**Location**: `coordinators/application-coordinator/`

**Specialists**:
- **Job Analyst**: Analyzes job descriptions to extract requirements
- **Content Tailor**: Tailors CV content to job requirements
- **CV Assembler**: Assembles complete CVs from tailored content

**Common Workflows**:
```
Create CV → Job Analyst → Content Tailor → CV Assembler
Tailor CV → Job Analyst → Content Tailor
Analyze Job → Job Analyst
```

**Key Files**:
- `application-coordinator.service.ts` - Main service
- `application-coordinator.module.ts` - NestJS module
- `README.md` - Detailed documentation

### Profiling Coordinator

**Purpose**: Orchestrates profile data operations

**Location**: `coordinators/profiling-coordinator/`

**Specialists**:
- **Fact Extractor**: Extracts structured facts from unstructured text
- **Profile Curator**: Manages profile data (CRUD operations)
- **Profile Interviewer**: Conducts interactive profile building

**Common Workflows**:
```
Import Resume → Profile Interviewer → Fact Extractor → Profile Curator
Build Profile → Profile Interviewer (interactive)
Extract Facts → Fact Extractor → Profile Curator
```

**Key Files**:
- `profiling-coordinator.service.ts` - Main service
- `profiling-coordinator.module.ts` - NestJS module
- `README.md` - Detailed documentation

### Design Coordinator

**Purpose**: Orchestrates template design operations

**Location**: `coordinators/design-coordinator/`

**Specialists**:
- **Layout Engineer**: Manages template HTML structure
- **Style Stylist**: Manages template CSS styling

**Common Workflows**:
```
Create Template → Layout Engineer → Style Stylist
Customize Style → Style Stylist
Update Layout → Layout Engineer
```

**Key Files**:
- `design-coordinator.service.ts` - Main service
- `design-coordinator.module.ts` - NestJS module

## Routing Mechanism

### Tool-Based Routing

Coordinators use the `route_to` tool for routing decisions:

```typescript
// Route to specialist
route_to({
  next: 'content_tailor',
  reasoning: 'Need to tailor CV content',
  user_facing_msg: 'Tailoring your CV content...',
  prompt: 'Focus on technical skills for software engineer role',
});

// Route with delegate sequence
route_to({
  next: 'fact_extractor',
  reasoning: 'Need to extract and store facts',
  user_facing_msg: 'Processing your resume...',
  delegate_sequence: [
    { agent: 'fact_extractor', prompt: 'Extract all facts' },
    { agent: 'profile_curator', prompt: 'Store in database' }
  ]
});

// Wait for user input
route_to({
  next: 'wait_for_user',
  reasoning: 'Need more information from user',
  user_facing_msg: 'Tell me about your most recent job',
});

// Hand back to supervisor
route_to({
  next: 'supervisor',
  reasoning: 'Workflow complete',
  user_facing_msg: 'Your CV is ready!',
});
```

### Routing Targets

| Target | Description | When to Use |
|--------|-------------|-------------|
| `specialist_name` | Route to specific specialist | Delegate task execution |
| `wait_for_user` | Pause for user input | Need clarification or more info |
| `supervisor` | Hand back to supervisor | Workflow complete |
| `__end__` | End turn, stay active | Waiting for next user message |

## Delegate Sequences

### What are Delegate Sequences?

Delegate sequences allow coordinators to chain multiple specialists without round-trips to the coordinator agent node. This reduces LLM calls and improves performance.

### How They Work

```
┌─────────────────────────────────────────────────────────────┐
│  WITHOUT Delegate Sequence (3 coordinator LLM calls)         │
│                                                               │
│  Coordinator → Specialist A → Coordinator                     │
│                              → Specialist B → Coordinator     │
│                                              → Specialist C   │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│  WITH Delegate Sequence (1 coordinator LLM call)             │
│                                                               │
│  Coordinator → Specialist A → Specialist B → Specialist C    │
│              (sequence_router handles chaining)               │
└─────────────────────────────────────────────────────────────┘
```

### Example Usage

```typescript
// Coordinator routes with delegate sequence
route_to({
  next: 'fact_extractor',
  delegate_sequence: [
    { 
      agent: 'fact_extractor', 
      prompt: 'Extract facts from resume text' 
    },
    { 
      agent: 'profile_curator', 
      prompt: 'Store extracted facts in database' 
    }
  ]
});

// Execution flow:
// 1. Routes to fact_extractor
// 2. Fact extractor executes, returns to sequence_router
// 3. Sequence_router pops next: profile_curator
// 4. Routes to profile_curator
// 5. Profile curator executes, returns to sequence_router
// 6. Sequence complete, routes back to coordinator agent
```

### Benefits

- **Performance**: Reduces coordinator LLM calls by 50-70%
- **Cost**: Lower token usage
- **Latency**: Faster execution for known patterns
- **Reliability**: Coordinator maintains control throughout

## Key Files

### Core Implementation

| File | Purpose | Key Exports |
|------|---------|-------------|
| `<coordinator>.service.ts` | Main service implementation | `<Coordinator>Service`, `create<Coordinator>Graph()` |
| `<coordinator>.module.ts` | NestJS module definition | `<Coordinator>Module` |

### Shared Utilities

| File | Purpose | Location |
|------|---------|----------|
| `coordinator-graph-builder.ts` | Standardized graph builder | `coordinators/shared/coordinator-graph-builder.ts` |
| `state-filter.util.ts` | Specialist state filtering | `../utils/state-filter.util.ts` |
| `agent-node.util.ts` | Executes agent node logic | `../utils/agent-node.util.ts` |
| `create-tool-node.util.ts` | Creates tool execution node | `../specialists/shared/create-tool-node.util.ts` |

### Tools

| Tool | Purpose | Location |
|------|---------|----------|
| `RoutingTool` | Routing decisions | `../tools/routing.tool.ts` |
| `TodoWriteTool` | Task management | `../tools/todo-write.tool.ts` |

### Prompts

| File | Purpose | Location |
|------|---------|----------|
| `coordinators/<name>/config.ts` | Coordinator prompt configuration | `../prompts/coordinators/<name>/config.ts` |
| `coordinators/<name>/sections/` | Prompt sections | `../prompts/coordinators/<name>/sections/` |
| `coordinators/shared/` | Shared coordinator components | `../prompts/coordinators/shared/` |

### Types

| File | Purpose | Location |
|------|---------|----------|
| `agent-state.ts` | State annotation and types | `../../types/agent-state.ts` |
| `hierarchy.types.ts` | Hierarchy-specific types | `../types/hierarchy.types.ts` |

## State Management

### State Annotation

Coordinators use `CoordinatorStateAnnotation` (extends `AgentStateAnnotation`):

```typescript
{
  messages: BaseMessage[],           // Conversation history
  routing: {
    next_agent?: string,             // Next routing target
    reasoning?: string,              // Routing reasoning
    active_agent?: string,           // Currently active agent
    active_coordinator?: string,     // Currently active coordinator
    active_specialist?: string,      // Currently active specialist
    user_facing_msg?: string,        // Message for user
    delegate_sequence?: Array<{      // Specialist chaining
      agent: string,
      prompt?: string,
    }>,
    context?: {                      // Context for specialists
      prompt?: string,
    },
  },
  shared_artifacts: Record<string, unknown>, // Shared data
  context: {
    authUserId: string,
    sessionId: string,
    // ... other context
  },
}
```

### Checkpointing

Coordinators use independent checkpointing:

```typescript
// Independent checkpointer for task memory
const compiledGraph = workflow.compile({ checkpointer: true });
```

**Benefits**:
- Task memory within workflow
- Independent from supervisor's conversation state
- Faster than PostgreSQL checkpointing
- Automatically cleaned up after workflow

## Common Workflows

### Simple Specialist Delegation

```
Supervisor → Coordinator
  ↓
Coordinator Agent (plans workflow)
  ↓ route_to(specialist_a)
  ↓
Specialist A (executes task)
  ↓ Returns to sequence_router
  ↓
Sequence Router (no sequence)
  ↓ Routes to agent
  ↓
Coordinator Agent (reviews result)
  ↓ route_to(supervisor)
  ↓
Returns to Supervisor
```

### Delegate Sequence

```
Supervisor → Coordinator
  ↓
Coordinator Agent (plans workflow)
  ↓ route_to(specialist_a, delegate_sequence: [A, B, C])
  ↓
Specialist A (executes)
  ↓ Returns to sequence_router
  ↓
Sequence Router (pops B from sequence)
  ↓ Routes to specialist_b
  ↓
Specialist B (executes)
  ↓ Returns to sequence_router
  ↓
Sequence Router (pops C from sequence)
  ↓ Routes to specialist_c
  ↓
Specialist C (executes)
  ↓ Returns to sequence_router
  ↓
Sequence Router (sequence complete)
  ↓ Routes to agent
  ↓
Coordinator Agent (reviews results)
  ↓ route_to(supervisor)
  ↓
Returns to Supervisor
```

### Interactive Workflow

```
Supervisor → Coordinator
  ↓
Coordinator Agent
  ↓ route_to(specialist_a)
  ↓
Specialist A (interactive)
  ↓ route_to(wait_for_user)
  ↓
Wait for User Node (interrupt())
  ↓
[User provides input]
  ↓
Specialist A (receives input directly via entry router)
  ↓ Continues work...
  ↓ route_to(__end__)
  ↓
Returns to Coordinator Agent
  ↓ route_to(supervisor)
  ↓
Returns to Supervisor
```

## Usage

### Creating a Coordinator Graph

```typescript
import { buildCoordinatorGraph } from '../shared/coordinator-graph-builder';

const coordinatorGraph = buildCoordinatorGraph({
  coordinatorName: 'application_coordinator',
  systemPrompt: buildPrompt('application_coordinator'),
  specialists: {
    job_analyst: jobAnalystGraph,
    content_tailor: contentTailorGraph,
    cv_assembler: cvAssemblerGraph,
  },
  typedLlm: llm,
  logger,
  todoService,
  sessionId,
  provider: 'openai',
});
```

### Using in Supervisor

```typescript
// In supervisor service
const applicationCoordinatorGraph = 
  this.applicationCoordinatorService.createGraph(
    authUserId,
    sessionId,
    'fast', // model group
    'openai', // provider
  );

// Add as subgraph node
const workflow = new StateGraph(AgentStateAnnotation)
  .addNode('application_coordinator', applicationCoordinatorGraph)
  // ... other nodes
```

## Testing

### Unit Tests

```typescript
describe('ApplicationCoordinator', () => {
  it('should route to job analyst', async () => {
    const graph = buildCoordinatorGraph({
      coordinatorName: 'application_coordinator',
      specialists: {
        job_analyst: mockJobAnalystGraph,
        content_tailor: mockContentTailorGraph,
        cv_assembler: mockCVAssemblerGraph,
      },
      // ... other config
    });
    
    const result = await graph.invoke({
      messages: [new HumanMessage('Analyze this job')],
    });
    
    expect(result.routing.next_agent).toBe('job_analyst');
  });
});
```

### Integration Tests

```typescript
describe('Coordinator Integration', () => {
  it('should execute delegate sequence', async () => {
    const result = await coordinatorGraph.invoke({
      messages: [new HumanMessage('Import resume')],
    });
    
    // Verify sequence executed
    expect(result.shared_artifacts.factsExtracted).toBe(true);
    expect(result.shared_artifacts.factsStored).toBe(true);
  });
});
```

## Performance Considerations

- **Token Usage**: ~300-500 tokens per turn for workflow planning
- **Latency**: ~0.5-1 second for routing decisions
- **Model**: Fast model for efficient routing
- **Delegate Sequences**: Reduce coordinator LLM calls by 50-70%
- **Checkpointing**: Independent checkpointer (faster than PostgreSQL)

## Related Documentation

- [Application Coordinator](./application-coordinator/README.md)
- [Profiling Coordinator](./profiling-coordinator/README.md)
- [Design Coordinator](./design-coordinator/README.md)
- [Coordinator Graph Builder](./shared/coordinator-graph-builder.ts)
- [Specialists Overview](../specialists/README.md)
- [Hierarchical System Overview](../README.md)
