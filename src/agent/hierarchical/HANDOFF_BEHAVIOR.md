# Handoff Behavior in Hierarchical Agent System

## Overview

The hierarchical agent system implements handoff through **LangGraph's checkpointing + interrupt mechanism**. When a coordinator or specialist calls `interrupt()` (via `wait_for_user`), the graph pauses and saves state. When the user responds, the graph resumes from where it left off, allowing the coordinator/specialist to maintain control across multiple user turns.

## How Handoff Works

### Method 1: Interactive Handoff (via interrupt) ✅ IMPLEMENTED

This is the primary handoff mechanism currently in use:

**Flow**:
1. Coordinator/specialist routes to `wait_for_user`
2. `wait_for_user` node calls `interrupt('waiting_for_user_input')`
3. Graph pauses and saves state to checkpoint (using `thread_id: sessionId`)
4. User sends new message
5. Graph checks for pending interrupts: `getState({ configurable: { thread_id: sessionId } })`
6. If interrupted, resumes with `Command({ resume: userMessage })`
7. Graph continues from where it left off (coordinator/specialist receives the message)

**Key Code**:
```typescript
// In wait_for_user node
const userInput = interrupt('waiting_for_user_input');

// In agent streaming service
const state = await agentExecutor.getState({
  configurable: { thread_id: sessionId }
});

if (state.next && state.next.length > 0) {
  // Graph is interrupted, resume with user message
  streamInput = new Command({ resume: userMessage });
}
```

### Method 2: Explicit Handoff (via active_agent) ❌ NOT IMPLEMENTED

This is the intended design but not currently implemented:

**Intended Flow**:
1. Supervisor routes to coordinator using `route_to` tool
2. Tool sets `routing.active_agent` to coordinator name
3. Next user message → entry router checks `active_agent`
4. Routes directly to coordinator (bypasses supervisor)
5. Coordinator routes to `supervisor` to hand back control

**Why Not Implemented**:
- Routing tools only set `next_agent`, not `active_agent`
- No code updates `active_agent` during routing
- Entry routers check `active_agent` but it always defaults to 'supervisor'

---

## Current Implementation (Interactive Handoff)

The hierarchical agent system implements a **true handoff pattern** where the supervisor can delegate control to coordinators, and coordinators maintain control until they explicitly hand back to the supervisor.

## Current Implementation (Interactive Handoff)

### 1. Coordinator/Specialist Calls wait_for_user

When a coordinator or specialist needs user input:

```typescript
route_to({
  next: 'wait_for_user',
  user_facing_msg: 'Tell me about your experience',
});
```

### 2. wait_for_user Node Calls interrupt()

The `wait_for_user` node pauses the graph:

```typescript
.addNode('wait_for_user', (state: AgentState) => {
  logger.debug(`wait_for_user node - calling interrupt()`);
  
  const userInput = interrupt('waiting_for_user_input');
  const userInputStr = typeof userInput === 'string' ? userInput : String(userInput);
  
  logger.debug(`User input received after interrupt: ${userInputStr}`);
  
  // Add user message to state
  return {
    messages: [new HumanMessage(userInputStr)],
    routing: {
      next_agent: undefined,
      reasoning: undefined,
    },
  };
})
```

### 3. Graph Pauses and Saves Checkpoint

- Graph execution stops at the `interrupt()` call
- Current state is saved to checkpoint with `thread_id: sessionId`
- Checkpoint includes:
  - All messages
  - Routing state
  - Shared artifacts
  - Specialist messages
  - Current node position

### 4. User Sends New Message

- User types response in chat
- Frontend sends message to backend
- Backend invokes graph with same `sessionId`

### 5. Graph Checks for Pending Interrupts

Before starting execution, the streaming service checks for interrupts:

```typescript
const state = await agentExecutor.getState({
  configurable: { thread_id: sessionId }
});

if (state.next && state.next.length > 0) {
  // Graph is interrupted at a node
  logger.debug(`Resuming interrupted graph at node: ${state.next.join(', ')}`);
  
  // Extract user message
  const userMessage = extractUserMessage(initialState);
  
  // Resume with Command
  streamInput = new Command({ resume: userMessage });
}
```

### 6. Graph Resumes from Checkpoint

- Graph loads state from checkpoint
- Resumes execution at the `wait_for_user` node
- `interrupt()` returns the user's message
- Node adds message to state and routes back to agent
- **Coordinator/specialist receives the message directly**

### 7. Coordinator/Specialist Continues

The coordinator/specialist that called `wait_for_user` receives the user's message and continues its workflow:

```typescript
// Coordinator receives user message
// Processes it
// Can call wait_for_user again for multi-turn conversation
// Or route to __end__ when done
```

## Example Flow

```
User: "Help me build my profile"
    ↓
Supervisor (analyzes intent)
    ↓ route_to(profiling_coordinator)
    ↓
Profiling Coordinator
    ↓ route_to(profile_interviewer)
    ↓
Profile Interviewer (interactive specialist)
    ↓ "Tell me about your most recent job"
    ↓ route_to(wait_for_user)
    ↓
wait_for_user node calls interrupt()
    ↓ Graph pauses, saves checkpoint
    ↓
[User responds: "I worked at Google as a Senior Engineer"]
    ↓
Graph checks for interrupts → finds pending interrupt
    ↓ Resumes with Command({ resume: userMessage })
    ↓
wait_for_user node returns user message
    ↓
Profile Interviewer (receives message directly, bypasses supervisor!)
    ↓ Processes response
    ↓ "Great! Tell me about your responsibilities"
    ↓ route_to(wait_for_user)
    ↓
[Continues multi-turn conversation...]
    ↓
Profile Interviewer: "Thank you!"
    ↓ route_to(__end__)
    ↓
Returns to Profiling Coordinator
    ↓ route_to(__end__)
    ↓
Returns to Supervisor
    ↓
[Next user message starts from supervisor]
```

## Key Benefits

1. **True Multi-Turn Conversations**: Coordinators/specialists can have extended conversations with users
2. **State Preservation**: All context is preserved across interrupts via checkpointing
3. **Efficient**: No need to route through supervisor for each user response
4. **Natural UX**: Feels like talking to a single agent, not a hierarchy
5. **Flexible**: Can interrupt at any point in the workflow

## Checkpointing Details

**Supervisor Level**:
- Uses PostgreSQL checkpointer
- `thread_id: sessionId`
- Persists across sessions
- Enables conversation history

**Coordinator Level**:
- Uses independent checkpointer
- Scoped to coordinator execution
- Cleared when coordinator completes

**Specialist Level**:
- No checkpointing (stateless)
- Relies on coordinator's checkpoint when interactive

## Testing Handoff

To verify handoff is working:

1. **Check for interrupt**: Look for `interrupt()` call in logs
2. **Verify checkpoint save**: Check that state is saved
3. **Confirm resume**: Look for `Command({ resume: ... })` in logs
4. **Validate direct routing**: Ensure coordinator/specialist receives message without supervisor involvement

## Related Documentation

- [Supervisor README](./supervisor/README.md) - Supervisor implementation
- [Coordinator README](./coordinators/README.md) - Coordinator implementation
- [Hierarchical README](./README.md) - System overview
