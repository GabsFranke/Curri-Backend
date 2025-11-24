# Hierarchical Multi-Agent Architecture

This directory contains the implementation of Curri's hierarchical multi-agent system, designed to handle complex CV and profile operations through a coordinated network of specialized AI agents using LangGraph's subgraph composition pattern.

## Architecture Overview

The system follows a 4-tier hierarchy where each tier delegates to the tier below through LangGraph subgraphs:

```
┌─────────────────────────────────────────────────────────────┐
│                     TIER 1: SUPERVISOR                       │
│                                                               │
│  SupervisorAgent - Top-level orchestrator                    │
│  • Analyzes user intent and routes to coordinators          │
│  • Manages conversation context with checkpointing          │
│  • Coordinates multi-coordinator workflows                  │
│  • Provides user-friendly responses                         │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                   TIER 2: COORDINATORS                       │
│                                                               │
│  DocumentCoordinator          ProfilingCoordinator           │
│  • CV/template workflows      • Profile CRUD workflows       │
│  • Multi-specialist tasks     • Resume import workflows      │
│  • Quality assurance          • Profile analysis workflows   │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    TIER 3: SPECIALISTS                       │
│                                                               │
│  CVContentSpecialist          ProfileSectionSpecialist       │
│  TemplateCompositionSpec.     ProfileImportSpecialist        │
│  CVReviewSpecialist           ProfileAnalysisSpecialist      │
│                               ProfileMetadataSpecialist      │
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

## Directory Structure

```
hierarchical/
├── supervisor/                 # Tier 1: Top-level orchestrator
│   ├── supervisor-agent.service.ts
│   ├── supervisor-agent.module.ts
│   ├── README.md
│   └── ARCHITECTURE.md
│
├── coordinators/               # Tier 2: Mid-level coordinators
│   ├── application-coordinator/   # CV and template operations
│   │   ├── application-coordinator.service.ts
│   │   ├── application-coordinator.module.ts
│   │   └── README.md
│   └── profiling-coordinator/  # Profile operations
│       ├── profiling-coordinator.service.ts
│       ├── profiling-coordinator.module.ts
│       └── README.md
│
├── specialists/                # Tier 3: Focused specialists
│   ├── cv-content/            # CV content generation
│   ├── cv-review/             # CV quality review
│   ├── template-composition/  # Template creation
│   ├── profile-section/       # Profile CRUD operations
│   ├── profile-import/        # Resume import and parsing
│   ├── profile-analysis/      # Profile quality analysis
│   └── profile-metadata/      # Metadata extraction (shared)
│
├── errors/                     # Custom error classes
│   ├── agent-execution.error.ts
│   ├── coordinator-execution.error.ts
│   └── specialist-execution.error.ts
│
├── types/                      # Type definitions
│   ├── coordinator.types.ts
│   ├── specialist.types.ts
│   └── hierarchy.types.ts
│
└── utils/                      # Utility functions
    └── artifact-management.util.ts
```

## Key Concepts

### Hierarchical Delegation

Each tier delegates to the tier below using LangGraph's subgraph composition:
- **Supervisor** → Coordinators (as subgraph nodes with routing via Command objects)
- **Coordinators** → Specialists (as subgraph nodes with routing via Command objects)
- **Specialists** → Domain Tools (via tool binding and tool calls)

### Routing Mechanism

All agents use XML-based routing tags in their responses:
```xml
<routing>
  <next>agent_name</next>
  <reasoning>brief explanation</reasoning>
</routing>
```

Valid routing targets:
- Supervisor: `application_coordinator`, `profiling_coordinator`, `__end__`
- Coordinators: specialist names or `__end__`
- Specialists: No routing (return to parent automatically)

### State Management

- **Supervisor**: Maintains conversation state with PostgreSQL checkpointing
- **Coordinators**: Independent checkpointing for task memory (checkpointer: true)
- **Specialists**: Stateless, no checkpointing
- **Shared Artifacts**: Passed up the hierarchy via `shared_artifacts` field (cvId, templateId, profileData)

### Model Selection

- **Supervisor**: Quality model for intent analysis and conversation
- **Coordinators**: Fast model for routing decisions
- **Specialists**: Quality model for content operations

### Handoff Behavior

When an agent routes to a child agent, it hands off control:
- Child agent receives subsequent user messages directly
- Parent agent is bypassed until child completes
- Child routes to `__end__` to hand back control
- Tracked via `active_agent` and `active_coordinator`/`active_specialist` state fields

### Error Handling

Custom error classes for each tier:
- `AgentExecutionError` - Generic agent errors with tier and agent name
- `CoordinatorExecutionError` - Coordinator-specific errors with task context
- `SpecialistExecutionError` - Specialist-specific errors with operation context

All errors include:
- User-friendly messages
- Detailed context for logging
- JSON serialization for monitoring

## Common Workflows

### Simple CV Creation
```
User: "Create a CV for this job"
  ↓
Supervisor (analyzes intent)
  ↓
Routes to: application_coordinator
  ↓
Document Coordinator (plans workflow)
  ↓
Routes to: cv_content_specialist
  ↓
CV Content Specialist (generates content using CV writer tools)
  ↓
Returns to: Document Coordinator
  ↓
Routes to: __end__
  ↓
Returns to: Supervisor
  ↓
Supervisor responds to user with cvId
```

### Multi-Coordinator Workflow
```
User: "Import my resume and create a CV"
  ↓
Supervisor (analyzes intent)
  ↓
Routes to: profiling_coordinator
  ↓
Profiling Coordinator → profile_import_specialist
  ↓
Returns to: Supervisor with import summary
  ↓
Supervisor (analyzes result)
  ↓
Routes to: application_coordinator
  ↓
Document Coordinator → cv_content_specialist
  ↓
Returns to: Supervisor with cvId
  ↓
Supervisor responds to user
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
    // Process chunk...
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

## Testing

Each component has its own test suite:

```bash
# Run all hierarchical agent tests
npm test -- hierarchical

# Run specific tier tests
npm test -- hierarchical/supervisor
npm test -- hierarchical/coordinators
npm test -- hierarchical/specialists

# Run specific component tests
npm test -- hierarchical/coordinators/application-coordinator
npm test -- hierarchical/specialists/cv-content
```

## Performance Considerations

- **Token Usage**: ~2000-5000 tokens per simple workflow
  - Supervisor: ~500-1000 tokens (intent analysis)
  - Coordinators: ~300-500 tokens (routing)
  - Specialists: ~1000-3000 tokens (actual work)

- **Latency**: Multi-tier workflows add latency but improve quality
  - Simple workflows: 2-5 seconds
  - Complex workflows: 5-15 seconds

- **Parallel Execution**: Coordinators can invoke multiple specialists in parallel (future enhancement)

## Related Documentation

- [Design Document](../../../specs/hierarchical-multi-agent-architecture/design.md)
- [Requirements Document](../../../specs/hierarchical-multi-agent-architecture/requirements.md)
- [Supervisor Architecture](./supervisor/ARCHITECTURE.md)
- [Development Plan](../../../specs/hierarchical-multi-agent-architecture/development-plan.md)
