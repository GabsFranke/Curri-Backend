# Specialist Agents (Tier 3)

Specialist agents are focused task executors that use domain tools to perform specific operations. They are the workhorses of the hierarchical system, handling actual data manipulation and content generation.

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Graph Structure](#graph-structure)
- [Specialist Domains](#specialist-domains)
- [Interactive vs Non-Interactive](#interactive-vs-non-interactive)
- [Key Files](#key-files)
- [State Management](#state-management)
- [Common Patterns](#common-patterns)
- [Usage](#usage)
- [Testing](#testing)

## Overview

### Responsibilities

1. **Task Execution**: Execute specific tasks using domain tools
2. **Tool Orchestration**: Call appropriate tools in correct sequence
3. **Data Validation**: Validate inputs and outputs
4. **Error Handling**: Handle tool execution errors gracefully
5. **Result Formatting**: Format results for coordinator consumption

### Specialist Organization

Specialists are organized by domain:

| Domain | Location | Specialists | Tools Used |
|--------|----------|-------------|------------|
| **Application Domain** | `application-domain/` | Job Analyst, Content Tailor, CV Assembler | CV Writer Tools (50+) |
| **Profile Domain** | `profile-domain/` | Fact Extractor, Profile Curator, Profile Interviewer | Profile Builder (5), Profile State (17) |
| **Design Domain** | `design-domain/` | Layout Engineer, Style Stylist | Template Designer Tools (13) |

### Model Configuration

- **Model Type**: Quality (GPT-4, Claude Sonnet)
- **Reason**: High-quality content generation and analysis
- **Streaming**: Disabled for most specialists (enabled for interactive)
- **Checkpointing**: None (stateless for performance)

## Architecture

### Position in Hierarchy

```
┌─────────────────────────────────────────────────────────────┐
│                   TIER 2: COORDINATORS                       │
│                                                               │
│  Routes to specialists based on workflow plan                 │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    TIER 3: SPECIALISTS                       │
│                                                               │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         Specialist (specialist.service)              │  │
│  │                                                        │  │
│  │  • Receives task from coordinator                     │  │
│  │  • Calls domain tools to execute task                 │  │
│  │  • Validates results                                  │  │
│  │  • Returns formatted output                           │  │
│  │  • Can wait for user input (if interactive)           │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                               │
│  Tools (optional):                                            │
│  • route_to (interactive specialists only)                    │
│                                                               │
│  Domain Tools (10-50 per specialist):                         │
│  • Specific to specialist's domain                            │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     TIER 4: DOMAIN TOOLS                     │
│                                                               │
│  Execute actual operations (database, API calls, etc.)        │
└─────────────────────────────────────────────────────────────┘
```

## Graph Structure

### Interactive Specialist Node Diagram

```mermaid
graph TB
    START([START]) --> Agent[Agent Node]
    
    Agent -->|has tool calls| Tools[Tools Node]
    Agent -->|route_to called| CheckRouting{Check Routing}
    Agent -->|no tool calls, no routing| Agent
    
    Tools -->|route_to called| CheckRouting
    Tools -->|no routing| Agent
    
    CheckRouting -->|wait_for_user| WaitUser[Wait for User]
    CheckRouting -->|__end__| END([END])
    
    WaitUser -->|user responds| Agent
    
    style START fill:#90EE90
    style END fill:#FFB6C1
    style Agent fill:#87CEEB
    style Tools fill:#DDA0DD
    style WaitUser fill:#FFE4E1
    style CheckRouting fill:#FFE4B5
```

### Non-Interactive Specialist Node Diagram

```mermaid
graph TB
    START([START]) --> Agent[Agent Node]
    
    Agent -->|has tool calls| Tools[Tools Node]
    Agent -->|no tool calls| END([END])
    
    Tools -->|has more tool calls| Agent
    Tools -->|no more tool calls| END
    
    style START fill:#90EE90
    style END fill:#FFB6C1
    style Agent fill:#87CEEB
    style Tools fill:#DDA0DD
```

### Detailed Node Flow

```
┌─────────────────────────────────────────────────────────────┐
│              INTERACTIVE SPECIALIST GRAPH                    │
│                                                               │
│  ┌────────────┐                                              │
│  │   START    │                                              │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   AGENT NODE                        │                     │
│  │                                     │                     │
│  │  • Receives task from coordinator   │                     │
│  │  • Invokes LLM with system prompt   │                     │
│  │  • LLM can call:                    │                     │
│  │    - Domain tools (execute task)    │                     │
│  │    - route_to (routing)             │                     │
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
│  │  3. No tool calls, no routing       │                     │
│  │     → agent (loop)                  │                     │
│  │                                     │                     │
│  │  Note: Interactive specialists      │                     │
│  │  must explicitly route to __end__   │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ├──────────┬──────────┐                              │
│        ▼          ▼          ▼                              │
│  ┌─────────┐ ┌──────────┐ ┌────┐                          │
│  │  TOOLS  │ │   WAIT   │ │END │                          │
│  │  NODE   │ │   USER   │ │    │                          │
│  └─────────┘ └──────────┘ └────┘                          │
│        │          │                                          │
│        │          └──────────┐                              │
│        ▼                     ▼                              │
│  ┌────────────────────────────────────┐                     │
│  │   TOOLS CONDITIONAL EDGE            │                     │
│  │                                     │                     │
│  │  • route_to called? → route         │                     │
│  │  • No routing → agent               │                     │
│  └────────────────────────────────────┘                     │
│                                                               │
│  ┌────────────────────────────────────┐                     │
│  │   WAIT_FOR_USER NODE                │                     │
│  │                                     │                     │
│  │  • Calls interrupt() to pause       │                     │
│  │  • Waits for user input             │                     │
│  │  • Resumes with HumanMessage        │                     │
│  │  • Clears routing state             │                     │
│  │  • Routes back to agent             │                     │
│  └────────────────────────────────────┘                     │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│            NON-INTERACTIVE SPECIALIST GRAPH                  │
│                                                               │
│  ┌────────────┐                                              │
│  │   START    │                                              │
│  └─────┬──────┘                                              │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   AGENT NODE                        │                     │
│  │                                     │                     │
│  │  • Receives task from coordinator   │                     │
│  │  • Invokes LLM with system prompt   │                     │
│  │  • LLM calls domain tools           │                     │
│  │  • No route_to tool available       │                     │
│  │  • Returns Command with updates     │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   CONDITIONAL EDGE                  │                     │
│  │                                     │                     │
│  │  • Tool calls? → tools              │                     │
│  │  • No tool calls → END              │                     │
│  │                                     │                     │
│  │  Note: Non-interactive specialists  │                     │
│  │  auto-complete when done            │                     │
│  └────────────────────────────────────┘                     │
│        │                                                      │
│        ├──────────┐                                          │
│        ▼          ▼                                          │
│  ┌─────────┐  ┌────┐                                        │
│  │  TOOLS  │  │END │                                        │
│  │  NODE   │  │    │                                        │
│  └─────────┘  └────┘                                        │
│        │                                                      │
│        ▼                                                      │
│  ┌────────────────────────────────────┐                     │
│  │   TOOLS CONDITIONAL EDGE            │                     │
│  │                                     │                     │
│  │  • More tool calls? → agent         │                     │
│  │  • No more tool calls → END         │                     │
│  └────────────────────────────────────┘                     │
└─────────────────────────────────────────────────────────────┘
```

## Specialist Domains

### Application Domain

**Location**: `specialists/application-domain/`

**Purpose**: CV and job-related operations

#### Job Analyst

- **Purpose**: Analyzes job descriptions to extract requirements
- **Tools**: None (uses LLM analysis only)
- **Interactive**: No
- **Output**: Structured job requirements

#### Content Tailor

- **Purpose**: Tailors CV content to job requirements
- **Tools**: Profile reading tools, CV reading tools, send_tailored_content
- **Interactive**: No
- **Output**: Tailored CV content sent to CV Assembler

#### CV Assembler

- **Purpose**: Assembles complete CVs from tailored content
- **Tools**: CV Writer Tools (50+ tools)
- **Interactive**: No
- **Output**: Complete CV with cvId

### Profile Domain

**Location**: `specialists/profile-domain/`

**Purpose**: Profile data operations

#### Fact Extractor

- **Purpose**: Extracts structured facts from unstructured text
- **Tools**: None (uses LLM extraction only)
- **Interactive**: No
- **Output**: Structured facts (skills, technologies, achievements, metrics)

#### Profile Curator

- **Purpose**: Manages profile data (CRUD operations)
- **Tools**: Profile State Tools (17 tools)
- **Interactive**: No
- **Output**: Updated profile data

#### Profile Interviewer

- **Purpose**: Conducts interactive profile building conversations
- **Tools**: Profile reading tools, Fact Extractor tool
- **Interactive**: Yes
- **Output**: Collected profile information

### Design Domain

**Location**: `specialists/design-domain/`

**Purpose**: Template design operations

#### Layout Engineer

- **Purpose**: Manages template HTML structure
- **Tools**: Template Designer Tools (HTML-related)
- **Interactive**: No
- **Output**: Updated template HTML

#### Style Stylist

- **Purpose**: Manages template CSS styling
- **Tools**: Template Designer Tools (CSS-related)
- **Interactive**: No
- **Output**: Updated template styles

## Interactive vs Non-Interactive

### Interactive Specialists

**Configuration**:
```typescript
buildSpecialistGraph({
  specialistName: 'profile_interviewer',
  interactive: true, // Gets route_to tool
  // ...
});
```

**Characteristics**:
- Can wait for user input via `wait_for_user` node
- Must explicitly route to `__end__` to complete
- Uses `interrupt()` for human-in-the-loop
- Suitable for conversational workflows

**Example**: Profile Interviewer
```
Specialist: "Tell me about your most recent job"
  ↓ route_to(wait_for_user)
  ↓
[User responds]
  ↓
Specialist: "Great! What were your main responsibilities?"
  ↓ route_to(wait_for_user)
  ↓
[Continues conversation...]
```

### Non-Interactive Specialists

**Configuration**:
```typescript
buildSpecialistGraph({
  specialistName: 'cv_assembler',
  interactive: false, // No route_to tool
  // ...
});
```

**Characteristics**:
- Auto-complete when no tool calls remain
- No routing decisions needed
- Faster execution
- Suitable for deterministic tasks

**Example**: CV Assembler
```
Specialist receives tailored content
  ↓
Calls create_cv_metadata()
  ↓
Calls add_experience_item() (multiple times)
  ↓
Calls add_education_item() (multiple times)
  ↓
No more tool calls → auto-completes
```

## Key Files

### Core Implementation

| File | Purpose | Key Exports |
|------|---------|-------------|
| `<specialist>.service.ts` | Main service implementation | `<Specialist>Service`, `create<Specialist>Graph()` |
| `<specialist>.module.ts` | NestJS module definition | `<Specialist>Module` |

### Shared Utilities

| File | Purpose | Location |
|------|---------|----------|
| `specialist-graph-builder.ts` | Standardized graph builder | `specialists/shared/specialist-graph-builder.ts` |
| `create-tool-node.util.ts` | Creates tool execution node | `specialists/shared/create-tool-node.util.ts` |
| `agent-node.util.ts` | Executes agent node logic | `../utils/agent-node.util.ts` |
| `extract-tool-calls.util.ts` | Detects tool calls | `../utils/extract-tool-calls.util.ts` |

### Tools

| Tool | Purpose | Location |
|------|---------|----------|
| `RoutingTool` | Routing decisions (interactive only) | `../tools/routing.tool.ts` |
| Domain Tools | Specialist-specific operations | `../../tools/<domain>/` |

### Prompts

| File | Purpose | Location |
|------|---------|----------|
| `specialists/<domain>/<name>/config.ts` | Specialist prompt configuration | `../prompts/specialists/<domain>/<name>/config.ts` |
| `specialists/<domain>/<name>/sections/` | Prompt sections | `../prompts/specialists/<domain>/<name>/sections/` |
| `specialists/shared/` | Shared specialist components | `../prompts/specialists/shared/` |

### Types

| File | Purpose | Location |
|------|---------|----------|
| `agent-state.ts` | State annotation and types | `../../types/agent-state.ts` |
| `hierarchy.types.ts` | Hierarchy-specific types | `../types/hierarchy.types.ts` |

## State Management

### State Annotation

Specialists use `SpecialistStateAnnotation` (extends `AgentStateAnnotation`):

```typescript
{
  messages: BaseMessage[],           // Conversation history
  routing: {
    next_agent?: string,             // Next routing target (interactive only)
    reasoning?: string,              // Routing reasoning
    active_specialist?: string,      // This specialist (if waiting for user)
    context?: {                      // Context from coordinator
      prompt?: string,               // Specific instruction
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

### No Checkpointing

Specialists are stateless:
- No checkpointing for performance
- State passed from coordinator
- Results returned to coordinator
- No persistence needed

## Common Patterns

### Pattern 1: Simple Tool Execution

```
Coordinator → Specialist
  ↓
Specialist Agent (receives task)
  ↓
Calls tool_a()
  ↓
Calls tool_b()
  ↓
Calls tool_c()
  ↓
No more tool calls → auto-completes (non-interactive)
  ↓
Returns to Coordinator
```

### Pattern 2: Interactive Conversation

```
Coordinator → Specialist
  ↓
Specialist Agent
  ↓ "Tell me about X"
  ↓ route_to(wait_for_user)
  ↓
Wait for User (interrupt())
  ↓
[User responds]
  ↓
Specialist Agent (receives input directly)
  ↓ Processes response
  ↓ "Tell me about Y"
  ↓ route_to(wait_for_user)
  ↓
[Continues...]
  ↓
Specialist Agent
  ↓ route_to(__end__)
  ↓
Returns to Coordinator
```

### Pattern 3: Tool Sequence with Validation

```
Coordinator → Specialist
  ↓
Specialist Agent
  ↓
Calls read_tool() to get data
  ↓
Validates data
  ↓
Calls write_tool() to update
  ↓
Calls verify_tool() to confirm
  ↓
No more tool calls → completes
  ↓
Returns to Coordinator
```

### Pattern 4: Message Passing Between Specialists

```
Coordinator → Content Tailor
  ↓
Content Tailor
  ↓ Generates tailored content
  ↓ Calls send_tailored_content(content)
  ↓ Returns to Coordinator
  ↓
Coordinator → CV Assembler
  ↓
CV Assembler
  ↓ Receives content from shared_artifacts
  ↓ Assembles CV using content
  ↓ Returns cvId
  ↓
Returns to Coordinator
```

## Usage

### Creating a Specialist Graph

```typescript
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';

const specialistGraph = buildSpecialistGraph({
  specialistName: 'content_tailor',
  systemPrompt: buildPrompt('content_tailor_specialist'),
  tools: contentTailorTools,
  typedLlm: llm,
  logger,
  interactive: false, // or true
  provider: 'openai',
});
```

### Using in Coordinator

```typescript
// In coordinator service
const contentTailorGraph = this.contentTailorService.createGraph(
  authUserId,
  sessionId,
  'quality', // model group
  'openai', // provider
);

// Wrap for state filtering
const callContentTailor = createSpecialistWrapper(
  contentTailorGraph,
  logger,
  'content_tailor',
);

// Add to coordinator
const coordinatorGraph = buildCoordinatorGraph({
  coordinatorName: 'application_coordinator',
  specialists: {
    content_tailor: callContentTailor,
    // ... other specialists
  },
  // ... other config
});
```

## Testing

### Unit Tests

```typescript
describe('ContentTailorSpecialist', () => {
  it('should tailor CV content', async () => {
    const graph = buildSpecialistGraph({
      specialistName: 'content_tailor',
      systemPrompt: buildPrompt('content_tailor_specialist'),
      tools: mockTools,
      typedLlm: mockLlm,
      logger: mockLogger,
      interactive: false,
    });
    
    const result = await graph.invoke({
      messages: [new HumanMessage('Tailor content for software engineer')],
      shared_artifacts: { jobRequirements: {...} },
    });
    
    expect(result.shared_artifacts.tailoredContent).toBeDefined();
  });
});
```

### Integration Tests

```typescript
describe('Specialist Integration', () => {
  it('should execute tool sequence', async () => {
    const result = await specialistGraph.invoke({
      messages: [new HumanMessage('Create CV')],
    });
    
    // Verify tools were called
    expect(mockCreateCVTool).toHaveBeenCalled();
    expect(mockAddExperienceTool).toHaveBeenCalled();
    expect(result.shared_artifacts.cvId).toBeDefined();
  });
});
```

## Performance Considerations

- **Token Usage**: ~1000-3000 tokens per specialist invocation
- **Latency**: ~2-5 seconds for content generation
- **Model**: Quality model for high-quality output
- **No Checkpointing**: Stateless for faster execution
- **Tool Calls**: 5-20 tool calls per specialist on average

## Related Documentation

- [Application Domain Specialists](./application-domain/README.md)
- [Profile Domain Specialists](./profile-domain/README.md)
- [Design Domain Specialists](./design-domain/README.md)
- [Specialist Graph Builder](./shared/specialist-graph-builder.ts)
- [Coordinators Overview](../coordinators/README.md)
- [Hierarchical System Overview](../README.md)
