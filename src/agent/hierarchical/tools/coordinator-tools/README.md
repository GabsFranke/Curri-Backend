# Coordinator Tools (Tier 2 → Tier 1)

This directory contains tool wrappers for coordinator agents that can be invoked by the supervisor.

## Implementation Status

🔜 To be implemented in Phase 3 (Weeks 6-7)

## Tools

- `document-coordinator.tool.ts` - Wraps DocumentCoordinator as a tool
- `profiling-coordinator.tool.ts` - Wraps ProfilingCoordinator as a tool
- `index.ts` - Exports all coordinator tools

## Pattern

Each coordinator tool:
1. Uses `getCurrentTaskInput<AgentState>()` to access parent (supervisor) state
2. Invokes the coordinator graph with query and context
3. Returns a `Command` object with artifacts and messages
