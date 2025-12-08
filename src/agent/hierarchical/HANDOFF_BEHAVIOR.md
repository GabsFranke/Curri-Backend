# Handoff Behavior in Hierarchical Agent System

## Overview

The hierarchical agent system implements a **true handoff pattern** where the supervisor can delegate control to coordinators, and coordinators maintain control until they explicitly hand back to the supervisor.

## How Handoff Works

### 1. Supervisor Delegates to Coordinator

When the supervisor routes to a coordinator using the `route_to` tool:

```typescript
route_to({
  next: 'application_coordinator',
  reasoning: 'User wants to create a CV',
  user_facing_msg: 'I\'ll help you create a CV...',
});
```

The state is updated:
```typescript
{
  routing: {
    active_agent: 'application_coordinator',  // Coordinator takes control
    active_coordinator: 'application_coordinator',
  }
}
```

### 2. Coordinator Stays Active

Once active, the coordinator receives **all subsequent user messages directly** (supervisor is bypassed via the entry router node).

The coordinator can:

#### a) Continue the conversation (stay active)

```typescript
// Route to __end__ to wait for user input
route_to({
  next: '__end__',
  reasoning: 'Waiting for user input',
  user_facing_msg: 'What would you like to do next?',
});

// Result: routing.active_agent stays as 'application_coordinator'
```

#### b) Delegate to a specialist

```typescript
route_to({
  next: 'content_tailor',
  reasoning: 'Need to tailor CV content',
  user_facing_msg: 'Tailoring your CV content...',
});

// Specialist does work, returns to coordinator
// Result: routing.active_agent stays as 'application_coordinator'
```

#### c) Hand back to supervisor (end handoff)

```typescript
route_to({
  next: 'supervisor',
  reasoning: 'Document workflow complete',
  user_facing_msg: 'Your CV is ready!',
});

// Result: routing.active_agent changes to 'supervisor'
```

### 3. Entry Router Enforces Handoff

The supervisor's entry router checks `routing.active_agent` on every user message:

```typescript
.addConditionalEdges(START, (state: AgentState) => {
  const activeAgent = state.routing?.active_agent || 'supervisor';
  
  if (activeAgent === 'application_coordinator' || 
      activeAgent === 'profiling_coordinator' ||
      activeAgent === 'design_coordinator') {
    return activeAgent;  // Route directly to coordinator
  }
  
  return 'agent';  // Route to supervisor
});
```

**Key Point**: The entry router bypasses the supervisor agent node entirely when a coordinator is active, routing user messages directly to the active coordinator.

## Routing Decision Matrix

| Routing Target | Effect | routing.active_agent After |
|---------------|--------|---------------------------|
| `content_tailor` | Delegate to specialist | Unchanged (coordinator stays active) |
| `__end__` | Wait for user input | Unchanged (coordinator stays active) |
| `supervisor` | Hand back control | Changes to 'supervisor' |
| No routing | Wait for user input | Unchanged (coordinator stays active) |

## Example Flow

```
User: "Create a CV for this job"
    ↓
Entry Router (routing.active_agent: 'supervisor')
    ↓ Routes to 'agent' (supervisor agent node)
    ↓
Supervisor Agent: "I'll help you create a CV..."
    ↓ route_to(application_coordinator)
    ↓ Sets routing.active_agent: 'application_coordinator'
    ↓
Application Coordinator: "Let me analyze the job first..."
    ↓ route_to(job_analyst)
    ↓ routing.active_agent stays 'application_coordinator'
    ↓
Job Analyst: [analyzes job description]
    ↓ Returns to coordinator
    ↓
Application Coordinator: "Now I'll tailor your content..."
    ↓ route_to(content_tailor)
    ↓ routing.active_agent stays 'application_coordinator'
    ↓
Content Tailor: [tailors content]
    ↓ Returns to coordinator
    ↓
Application Coordinator: "Your CV is being assembled..."
    ↓ route_to(cv_assembler)
    ↓ routing.active_agent stays 'application_coordinator'
    ↓
CV Assembler: [assembles CV]
    ↓ Returns to coordinator
    ↓
Application Coordinator: "Your CV is ready! Would you like me to make any changes?"
    ↓ route_to(__end__) (waiting for user)
    ↓ routing.active_agent stays 'application_coordinator'
    ↓
User: "Yes, add more technical skills"
    ↓
Entry Router (routing.active_agent: 'application_coordinator')
    ↓ Routes directly to application_coordinator (bypasses supervisor!)
    ↓
Application Coordinator: "I'll add more technical skills..."
    ↓ route_to(content_tailor)
    ↓ routing.active_agent stays 'application_coordinator'
    ↓
Content Tailor: [updates content]
    ↓ Returns to coordinator
    ↓
Application Coordinator: "Done! Your CV has been updated."
    ↓ route_to(supervisor) (workflow complete)
    ↓ routing.active_agent changes to 'supervisor'
    ↓
Entry Router (routing.active_agent: 'supervisor')
    ↓ Routes to 'agent' (supervisor agent node)
    ↓
User: "Thanks! Can you help me with something else?"
    ↓
Supervisor Agent: "Of course! What would you like help with?"
```

## Key Benefits

1. **Persistent Context**: Coordinator maintains control across multiple user interactions
2. **Efficient Routing**: User messages go directly to the active coordinator (no supervisor overhead)
3. **Clear Handoff**: Explicit `supervisor` routing makes handoff intentions clear
4. **Flexible Workflows**: Coordinators can orchestrate multi-step workflows without losing control
5. **Natural Conversation**: Coordinators can have multi-turn conversations with users
6. **Performance**: Reduces unnecessary supervisor LLM calls

## Implementation Details

### Coordinator Agent Node

The coordinator agent node handles routing decisions:

```typescript
.addNode('agent', async (state: AgentState) => {
  const update = await executeAgentNode(state, typedLlm, logger, {
    agentType: 'coordinator',
    agentName: 'application_coordinator',
    systemPrompt: APPLICATION_COORDINATOR_SYSTEM_PROMPT,
    allowedNodes: ['job_analyst', 'content_tailor', 'cv_assembler', 'wait_for_user', '__end__'],
    enableLoopPrevention: true,
    tools: [routingTool, todoWriteTool],
    todoService,
    provider,
  });

  return new Command({ update });
});
```

**Key Points**:
- Uses `route_to` tool for routing decisions
- Can route to specialists, `wait_for_user`, `supervisor`, or `__end__`
- `routing.active_agent` is managed by the routing tool and coordinator exit logic

### Coordinator Exit Logic

When a coordinator completes, it checks where to route:

```typescript
.addConditionalEdges('application_coordinator', (state: AgentState) => {
  const activeAgent = state.routing?.active_agent || 'supervisor';
  
  if (activeAgent === 'application_coordinator') {
    return 'application_coordinator'; // Stay in coordinator
  }
  if (activeAgent === 'profiling_coordinator') {
    return 'profiling_coordinator'; // Switch to profiling coordinator
  }
  if (activeAgent === 'design_coordinator') {
    return 'design_coordinator'; // Switch to design coordinator
  }
  
  return 'agent'; // Return to supervisor
});
```

**Key Points**:
- Checks `routing.active_agent` to determine next step
- Can stay in same coordinator (for multi-turn conversations)
- Can switch to different coordinator (for multi-coordinator workflows)
- Returns to supervisor when `routing.active_agent` is 'supervisor'

### Supervisor Entry Router

The supervisor's entry router is the first node after START:

```typescript
.addConditionalEdges(START, (state: AgentState) => {
  const activeAgent = state.routing?.active_agent || 'supervisor';
  
  logger.debug(`Entry point routing - active_agent: ${activeAgent}`);
  
  if (activeAgent === 'application_coordinator' ||
      activeAgent === 'profiling_coordinator' ||
      activeAgent === 'design_coordinator') {
    return activeAgent; // Direct to coordinator
  }
  
  return 'agent'; // To supervisor
});
```

**Key Points**:
- First decision point in the graph
- Checks `routing.active_agent` to determine routing
- Bypasses supervisor agent node when coordinator is active
- Logs routing decision for debugging

## Handoff State Tracking

The handoff state is tracked in `state.routing`:

```typescript
// Coordinator is active
{
  routing: {
    active_agent: 'application_coordinator',
    active_coordinator: 'application_coordinator',
    active_specialist: undefined, // Set when specialist is waiting for user
  }
}

// Supervisor is active
{
  routing: {
    active_agent: 'supervisor',
    active_coordinator: undefined,
    active_specialist: undefined,
  }
}

// Specialist is waiting for user input (interactive)
{
  routing: {
    active_agent: 'application_coordinator',
    active_coordinator: 'application_coordinator',
    active_specialist: 'profile_interviewer', // Specialist waiting for user
  }
}
```

## Multi-Coordinator Handoff

The system supports switching between coordinators:

```
User: "Import my resume and create a CV"
    ↓
Supervisor
    ↓ route_to(profiling_coordinator)
    ↓ Sets routing.active_agent: 'profiling_coordinator'
    ↓
Profiling Coordinator (imports resume)
    ↓ route_to(supervisor) (import complete)
    ↓ Sets routing.active_agent: 'supervisor'
    ↓
Supervisor (analyzes result)
    ↓ route_to(application_coordinator)
    ↓ Sets routing.active_agent: 'application_coordinator'
    ↓
Application Coordinator (creates CV)
    ↓ route_to(supervisor) (CV complete)
    ↓ Sets routing.active_agent: 'supervisor'
    ↓
Supervisor responds to user
```

## Interactive Specialist Handoff

Interactive specialists can maintain control for multi-turn conversations:

```
Profiling Coordinator
    ↓ route_to(profile_interviewer)
    ↓ Sets routing.active_specialist: 'profile_interviewer'
    ↓
Profile Interviewer: "Tell me about your most recent job"
    ↓ route_to(wait_for_user)
    ↓
[User responds]
    ↓
Entry Router (routing.active_specialist: 'profile_interviewer')
    ↓ Routes directly to profile_interviewer (bypasses coordinator!)
    ↓
Profile Interviewer: "Great! What were your main responsibilities?"
    ↓ route_to(wait_for_user)
    ↓
[Continues conversation...]
    ↓
Profile Interviewer: "Thank you!"
    ↓ route_to(__end__)
    ↓ Clears routing.active_specialist
    ↓
Returns to Coordinator
```

## Testing Handoff

To verify handoff is working:

1. **Check Entry Router Logs**:
   ```
   Entry point routing - active_agent: supervisor
   Entry point routing - active_agent: application_coordinator
   ```

2. **Verify Direct Routing**:
   - After coordinator is active, user messages should go directly to coordinator
   - Supervisor agent node should not be invoked

3. **Confirm Handback**:
   - After coordinator routes to `supervisor`, supervisor should regain control
   - Next user message should go to supervisor agent node

4. **Test Multi-Turn Conversations**:
   - Coordinator should maintain control across multiple user turns
   - Coordinator should only hand back when explicitly routing to `supervisor`

## Debugging Handoff Issues

### Issue: Coordinator not receiving user messages

**Check**:
- Is `routing.active_agent` set correctly?
- Is entry router checking `routing.active_agent`?
- Are coordinator exit edges checking `routing.active_agent`?

**Solution**:
- Ensure coordinator sets `routing.active_agent` when routing to `__end__`
- Verify entry router conditional edge logic
- Check coordinator exit conditional edge logic

### Issue: Supervisor not regaining control

**Check**:
- Is coordinator routing to `supervisor`?
- Is coordinator exit edge returning to 'agent'?

**Solution**:
- Ensure coordinator calls `route_to({ next: 'supervisor' })`
- Verify coordinator exit edge returns 'agent' when `routing.active_agent` is 'supervisor'

### Issue: Infinite loop in coordinator

**Check**:
- Is coordinator routing to `__end__` or `supervisor`?
- Is there a loop prevention mechanism?

**Solution**:
- Ensure coordinator has exit condition
- Enable loop prevention in `executeAgentNode` options
- Add explicit routing to `__end__` or `supervisor`

## Best Practices

1. **Always set active_agent**: When routing to a coordinator, set `routing.active_agent`
2. **Explicit handback**: Use `route_to({ next: 'supervisor' })` to hand back control
3. **Clear exit conditions**: Coordinators should have clear exit conditions
4. **Log routing decisions**: Log `routing.active_agent` for debugging
5. **Test multi-turn**: Test coordinator behavior across multiple user turns
6. **Handle edge cases**: Handle cases where coordinator needs to switch to another coordinator

## Related Documentation

- [Supervisor README](./supervisor/README.md) - Supervisor implementation
- [Coordinator README](./coordinators/README.md) - Coordinator implementation
- [Hierarchical README](./README.md) - System overview
