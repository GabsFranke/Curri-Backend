# Hierarchical Multi-Agent Architecture

This module implements a 4-tier multi-agent system for Curri's AI-powered CV builder using LangGraph's nested subagent pattern.

## Architecture Overview

```
Tier 1: Supervisor
    ↓
Tier 2: Coordinators (Document, Profiling)
    ↓
Tier 3: Specialists (CV Content, Template, Profile, etc.)
    ↓
Tier 4: Domain Tools (existing tools)
```

## Directory Structure

```
hierarchical/
├── supervisor/                 # Tier 1: Top-level orchestrator
├── coordinators/              # Tier 2: Domain workflow orchestrators
│   ├── document-coordinator/  # CV and template operations
│   └── profiling-coordinator/ # Profile operations
├── specialists/               # Tier 3: Focused task executors
│   ├── cv-content/           # CV content generation
│   ├── template-composition/ # Template creation
│   ├── cv-review/            # CV validation
│   ├── profile-section/      # Profile CRUD operations
│   ├── profile-import/       # Resume import
│   └── profile-analysis/     # Profile quality analysis
├── tools/                     # Agent-as-tool wrappers
│   ├── coordinator-tools/    # Coordinator tool wrappers
│   └── specialist-tools/     # Specialist tool wrappers
├── types/                     # Shared type definitions
│   ├── coordinator.types.ts  # Coordinator schemas and types
│   ├── specialist.types.ts   # Specialist schemas and types
│   └── hierarchy.types.ts    # Hierarchy-specific types
├── errors/                    # Error hierarchy
│   ├── agent-execution.error.ts
│   ├── coordinator-execution.error.ts
│   └── specialist-execution.error.ts
├── utils/                     # Utility functions
│   └── state-injection.util.ts
└── index.ts                   # Main exports
```

## Implementation Status

### ✅ Phase 1: Foundation (Weeks 1-2) - COMPLETED

- [x] Enhanced AgentState with hierarchical fields
- [x] Base directory structure
- [x] Shared type definitions
- [x] Error hierarchy
- [x] State injection utilities

### 🔜 Phase 2: Specialist Agents (Weeks 3-5)

- [ ] CV Content Specialist
- [ ] Template Composition Specialist
- [ ] CV Review Specialist
- [ ] Profile Section Specialist
- [ ] Profile Import Specialist
- [ ] Profile Analysis Specialist

### 🔜 Phase 3: Coordinator Agents (Weeks 6-7)

- [ ] Document Coordinator
- [ ] Profiling Coordinator

### 🔜 Phase 4: Supervisor Agent (Week 8)

- [ ] Supervisor Agent

### 🔜 Phase 5: Integration and Testing (Weeks 9-10)

- [ ] Agent Router updates
- [ ] Agent Streaming updates
- [ ] End-to-end integration testing
- [ ] Monitoring and observability

### 🔜 Phase 6: Rollout and Migration (Weeks 11-12)

- [ ] Feature flag system
- [ ] Gradual rollout
- [ ] Documentation

## Key Concepts

### Agent-as-Tool Pattern

All coordinators and specialists are wrapped as tools using the `tool()` decorator from LangChain. This allows parent agents to invoke child agents as if they were regular tools.

### State Context Injection

Child agents receive parent state via `getCurrentTaskInput<AgentState>()`, giving them access to:
- Conversation messages
- Shared artifacts
- User context

### Command Objects

Agents return `Command` objects to update multiple state fields:
```typescript
return new Command({
  update: {
    shared_artifacts: { cvId: 'cv-123' },
    messages: [new ToolMessage({ content: 'Done', tool_call_id })],
  },
});
```

### Hierarchy Tracking

The enhanced AgentState tracks execution through all tiers:
- `active_coordinator` - Currently executing coordinator
- `active_specialist` - Currently executing specialist
- `hierarchy_history` - Complete execution path
- `shared_artifacts` - Data passed between tiers

## Usage Examples

### Creating a Hierarchy Entry

```typescript
import { createHierarchyEntry } from './utils';

const entry = createHierarchyEntry({
  tier: 'coordinator',
  agent: 'DocumentCoordinator',
  action: 'create_cv',
  result: { cvId: 'cv-123' },
});
```

### Creating a Command Response

```typescript
import { createSubagentResponse } from './utils';

return createSubagentResponse(
  'CV created successfully',
  toolCallId,
  { cvId: 'cv-123' },
);
```

### Handling Errors

```typescript
import { CoordinatorExecutionError } from './errors';

throw new CoordinatorExecutionError(
  'Failed to create CV',
  'DocumentCoordinator',
  'create_cv',
  { reason: 'Invalid job description' },
);
```

## Testing Strategy

Each tier can be tested independently:

- **Specialists**: Mock domain tools
- **Coordinators**: Mock specialist tools
- **Supervisor**: Mock coordinator tools
- **Integration**: Test complete workflows

## Design Documents

For detailed design information, see:
- `.kiro/specs/hierarchical-multi-agent-architecture/requirements.md`
- `.kiro/specs/hierarchical-multi-agent-architecture/design.md`
- `.kiro/specs/hierarchical-multi-agent-architecture/tasks.md`

## Contributing

When implementing new agents:

1. Follow the agent-as-tool pattern
2. Use state injection utilities
3. Return Command objects with artifacts
4. Add hierarchy tracking
5. Include comprehensive tests
6. Update this README with status

## References

- [LangGraph Documentation](https://langchain-ai.github.io/langgraph/)
- [Agent-as-Tool Pattern](https://langchain-ai.github.io/langgraph/how-tos/subgraph/)
- [State Management](https://langchain-ai.github.io/langgraph/concepts/low_level/#state)
