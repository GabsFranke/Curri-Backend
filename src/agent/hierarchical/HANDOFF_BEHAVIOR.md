# Handoff Behavior in Hierarchical Agent System

## Overview

The hierarchical agent system implements a **true handoff pattern** where the supervisor can delegate control to coordinators, and coordinators maintain control until they explicitly hand back to the supervisor.

## How Handoff Works

### 1. Supervisor Delegates to Coordinator

When the supervisor routes to a coordinator:

```typescript
<routing>
  <next>application_coordinator</next>
  <reasoning>User wants to create a CV</reasoning>
</routing>
```

The state is updated:
```typescript
{
  active_agent: 'application_coordinator',  // Coordinator takes control
  active_coordinator: 'application_coordinator'
}
```

### 2. Coordinator Stays Active

Once active, the coordinator receives **all subsequent user messages directly** (supervisor is bypassed via the router node).

The coordinator can:

#### a) Continue the conversation (stay active)
```typescript
// No routing tags OR route to __end__
<routing>
  <next>__end__</next>
  <reasoning>Waiting for user input</reasoning>
</routing>

// Result: active_agent stays as 'application_coordinator'
```

#### b) Delegate to a specialist
```typescript
<routing>
  <next>cv_content_specialist</next>
  <reasoning>Need to generate CV content</reasoning>
</routing>

// Specialist does work, returns to coordinator
// Result: active_agent stays as 'application_coordinator'
```

#### c) Hand back to supervisor (end handoff)
```typescript
<routing>
  <next>supervisor</next>
  <reasoning>Document workflow complete</reasoning>
</routing>

// Result: active_agent changes to 'supervisor'
```

### 3. Router Node Enforces Handoff

The supervisor's router node checks `active_agent` on every user message:

```typescript
.addConditionalEdges('router', (state: AgentState) => {
  const activeAgent = state.active_agent || 'supervisor';
  if (activeAgent === 'application_coordinator' || activeAgent === 'profiling_coordinator') {
    return activeAgent;  // Route directly to coordinator
  }
  return 'agent';  // Route to supervisor
})
```

## Routing Decision Matrix

| Routing Target | Effect | active_agent After |
|---------------|--------|-------------------|
| `cv_content_specialist` | Delegate to specialist | Unchanged (coordinator stays active) |
| `__end__` | Wait for user input | Unchanged (coordinator stays active) |
| `supervisor` | Hand back control | Changes to 'supervisor' |
| No routing tags | Wait for user input | Unchanged (coordinator stays active) |
| Invalid routing | Wait for user input | Unchanged (coordinator stays active) |

## Example Flow

```
User: "Create a CV for this job"
    ↓
Supervisor (active_agent: 'supervisor')
    ↓ Routes to application_coordinator
    ↓ Sets active_agent: 'application_coordinator'
    ↓
Document Coordinator: "I'll create a CV for you..."
    ↓ Routes to cv_content_specialist
    ↓ active_agent stays 'application_coordinator'
    ↓
CV Content Specialist: [generates content]
    ↓ Returns to coordinator
    ↓
Document Coordinator: "Your CV is ready! Would you like me to review it?"
    ↓ Routes to __end__ (waiting for user)
    ↓ active_agent stays 'application_coordinator'
    ↓
User: "Yes, please review it"
    ↓
Router: active_agent is 'application_coordinator'
    ↓ Routes directly to application_coordinator (bypasses supervisor!)
    ↓
Document Coordinator: "I'll review it now..."
    ↓ Routes to cv_review_specialist
    ↓ active_agent stays 'application_coordinator'
    ↓
CV Review Specialist: [reviews content]
    ↓ Returns to coordinator
    ↓
Document Coordinator: "Review complete! Your CV looks great."
    ↓ Routes to supervisor (workflow complete)
    ↓ active_agent changes to 'supervisor'
    ↓
User: "Thanks! Can you help me with something else?"
    ↓
Router: active_agent is 'supervisor'
    ↓ Routes to supervisor agent
    ↓
Supervisor: "Of course! What would you like help with?"
```

## Key Benefits

1. **Persistent Context**: Coordinator maintains control across multiple user interactions
2. **Efficient Routing**: User messages go directly to the active coordinator (no supervisor overhead)
3. **Clear Handoff**: Explicit `supervisor` routing makes handoff intentions clear
4. **Flexible Workflows**: Coordinators can orchestrate multi-step workflows without losing control
5. **Natural Conversation**: Coordinators can have multi-turn conversations with users

## Implementation Details

### Coordinator Agent Node

```typescript
// No routing decision - stay active
if (!routingDecision) {
  return new Command({
    goto: END,
    update: {
      messages: [new AIMessage(userMessage)],
      // Don't change active_agent - coordinator stays active
      next_agent: END,
    },
  });
}

// Explicit handback to supervisor
if (routingDecision.next === 'supervisor') {
  return new Command({
    goto: END,
    update: {
      messages: [new AIMessage(userMessage)],
      active_agent: 'supervisor', // Explicit handback
      next_agent: END,
    },
  });
}

// Route to specialist or __end__ - stay active
return new Command({
  goto: nextNode,
  update: {
    messages: [new AIMessage(userMessage)],
    // Don't change active_agent - coordinator stays active
    next_agent: nextNode,
  },
});
```

### Supervisor Router Node

```typescript
.addNode('router', (state: AgentState) => {
  const activeAgent = state.active_agent || 'supervisor';
  return {}; // Just logs, routing happens in conditional edge
})
.addConditionalEdges('router', (state: AgentState) => {
  const activeAgent = state.active_agent || 'supervisor';
  if (activeAgent === 'application_coordinator' || activeAgent === 'profiling_coordinator') {
    return activeAgent; // Direct to coordinator
  }
  return 'agent'; // To supervisor
})
```

## Testing Handoff

To verify handoff is working:

1. Check logs for "Entry point router - active_agent: X"
2. Verify coordinator receives messages directly after initial handoff
3. Confirm supervisor only regains control after explicit `supervisor` routing
4. Test multi-turn conversations within a coordinator
