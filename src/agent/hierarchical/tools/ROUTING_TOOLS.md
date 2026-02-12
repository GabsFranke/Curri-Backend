# Hierarchical Routing Tools

This document describes the specialized routing tools for each level of the agent hierarchy.

## Overview

The hierarchical agent system uses three distinct routing tools, each tailored to the needs of its hierarchy level:

1. **SupervisorRoutingTool** - For top-level supervisors
2. **CoordinatorRoutingTool** - For mid-level coordinators
3. **SpecialistRoutingTool** - For bottom-level specialists

## Tool Comparison

| Feature | Supervisor | Coordinator | Specialist |
|---------|-----------|-------------|-----------|
| **Targets** | Coordinators, `__end__` | Specialists | `wait_for_user`, `__end__` |
| **Single Delegation** | ✓ (via `next`) | ✓ (via `agent`) | ✓ (via `next`) |
| **Sequence Delegation** | ✗ | ✓ (via `delegate_sequence`) | ✗ |
| **Reasoning** | ✓ | ✓ | ✓ |
| **Prompt** | ✗ | ✓ | ✗ |
| **User-Facing Message** | ✓ | ✓ | ✓ |
| **Task Status** | ✗ | ✓ | ✓ (required) |
| **Completed Todos** | ✗ | ✓ | ✓ |
| **Auto-Complete Todos** | ✗ | ✓ | ✓ |

## SupervisorRoutingTool

### Purpose
Routes between high-level coordinators or ends the conversation.

### Schema
```typescript
{
  next: string;              // Required: coordinator name or '__end__'
  reasoning?: string;        // Optional: why routing to this coordinator
  user_facing_msg?: string;  // Optional: high-level message for user
}
```

### Example Usage
```typescript
const tool = new SupervisorRoutingTool(
  ['application_coordinator', 'profiling_coordinator', '__end__'],
  logger
);

await tool.invoke({
  next: 'application_coordinator',
  reasoning: 'User wants to create a CV',
  user_facing_msg: 'Working on your CV application'
});
```

### Key Characteristics
- Simplest routing tool (no task tracking, no todos)
- High-level domain routing only
- User-facing messages focus on major workflow transitions

## CoordinatorRoutingTool

### Purpose
Orchestrates specialists through single delegation or sequences.

### Schema
```typescript
{
  // Single delegation (XOR with delegate_sequence)
  agent?: string;            // Specialist name
  reasoning?: string;        // Why delegating to this specialist
  prompt?: string;           // Instruction for specialist

  // Sequence delegation (XOR with agent)
  delegate_sequence?: Array<{
    agent: string;           // Specialist name
    reasoning?: string;      // Why this specialist in sequence
    prompt?: string;         // Instruction for this specialist
  }>;

  // Common fields
  user_facing_msg?: string;  // Task description for user
  task_status?: 'completed' | 'failed' | 'in_progress' | 'blocked';
  completed_todos?: string[]; // Todo IDs completed
}
```

### Example Usage

**Single Delegation:**
```typescript
const tool = new CoordinatorRoutingTool(
  ['fact_extractor', 'profile_writer', 'content_tailor'],
  logger,
  todoService,
  sessionId
);

await tool.invoke({
  agent: 'fact_extractor',
  reasoning: 'Need to extract work experience facts',
  prompt: 'Extract facts from user message',
  user_facing_msg: 'Analyzing your experience',
  task_status: 'in_progress'
});
```

**Sequence Delegation:**
```typescript
await tool.invoke({
  delegate_sequence: [
    {
      agent: 'fact_extractor',
      reasoning: 'Extract facts first',
      prompt: 'Extract all profile facts'
    },
    {
      agent: 'profile_writer',
      reasoning: 'Then store in database',
      prompt: 'Store extracted facts'
    }
  ],
  user_facing_msg: 'Processing your profile data',
  task_status: 'in_progress',
  completed_todos: ['2.1', '2.2']
});
```

### Key Characteristics
- Most complex routing tool
- Supports both single and sequence delegation (XOR constraint)
- Validates specialist names against allowed list
- Auto-completes todos when provided
- Provides prompts to guide specialists

## SpecialistRoutingTool

### Purpose
Indicates completion or need for user input.

### Schema
```typescript
{
  next: 'wait_for_user' | '__end__';  // Required: limited targets
  task_status: 'completed' | 'failed' | 'in_progress' | 'blocked'; // Required
  reasoning?: string;                  // Optional: why routing
  user_facing_msg?: string;            // Optional: outcome message
  completed_todos?: string[];          // Optional: completed todo IDs
}
```

### Example Usage
```typescript
const tool = new SpecialistRoutingTool(
  logger,
  todoService,
  sessionId
);

// Task completed
await tool.invoke({
  next: '__end__',
  task_status: 'completed',
  reasoning: 'Successfully extracted all facts',
  user_facing_msg: 'Work experience analyzed',
  completed_todos: ['1.1', '1.2']
});

// Need user input
await tool.invoke({
  next: 'wait_for_user',
  task_status: 'blocked',
  reasoning: 'Missing job description',
  user_facing_msg: 'Need job description to continue'
});
```

### Key Characteristics
- Simplest routing options (only 2 targets)
- Task status is required (specialists must report status)
- Auto-completes todos when provided
- User-facing messages focus on task outcomes

## Auto-Complete Todos Feature

Both CoordinatorRoutingTool and SpecialistRoutingTool support automatic todo completion:

1. Agent includes `completed_todos: ['1.1', '1.2']` in routing call
2. Tool automatically marks each todo as completed via TodoService
3. If todo service fails, error is logged but routing continues
4. Completed todos are still included in routing result for coordinator visibility

### Benefits
- Reduces coordinator overhead (no separate todo update calls)
- Ensures todos are marked complete immediately upon task completion
- Graceful degradation if todo service unavailable

## Migration from Generic RoutingTool

The original `RoutingTool` class is now deprecated in favor of these specialized tools:

### Before (Generic)
```typescript
const tool = new RoutingTool(
  ['specialist1', 'specialist2', '__end__'],
  logger,
  todoService,
  sessionId
);
```

### After (Specialized)

**For Supervisors:**
```typescript
const tool = new SupervisorRoutingTool(
  ['coordinator1', 'coordinator2', '__end__'],
  logger
);
```

**For Coordinators:**
```typescript
const tool = new CoordinatorRoutingTool(
  ['specialist1', 'specialist2'],
  logger,
  todoService,
  sessionId
);
```

**For Specialists:**
```typescript
const tool = new SpecialistRoutingTool(
  logger,
  todoService,
  sessionId
);
```

## Design Rationale

### Why Separate Tools?

1. **Type Safety**: Each tool has a schema matching its hierarchy level's needs
2. **Clear Constraints**: Specialists can't accidentally route to other specialists
3. **Reduced Complexity**: Each tool is simpler than a generic all-purpose tool
4. **Better Validation**: Schema validation catches errors at tool invocation time
5. **Self-Documenting**: Tool name and schema clearly indicate intended use

### Why XOR Constraint for Coordinators?

Coordinators must choose either single delegation OR sequence delegation, not both:
- Prevents ambiguous routing decisions
- Forces clear intent (one specialist vs. sequence)
- Simplifies routing logic in graph nodes

### Why Required task_status for Specialists?

Specialists are leaf nodes that must report outcomes:
- Coordinators need to know if specialist succeeded
- Enables error handling and retry logic
- Provides visibility into specialist execution

## Testing

Each routing tool has comprehensive unit tests covering:
- Schema validation (valid/invalid inputs)
- Todo auto-completion (success/failure cases)
- Logging behavior
- Error handling
- Instance methods

Run tests:
```bash
npm run test -- routing.tool.spec
```

## Future Enhancements

Potential improvements:
1. Add metrics/telemetry to routing decisions
2. Support conditional routing based on state
3. Add routing history tracking
4. Implement routing validation against graph structure
