# Specialist Tools (Tier 3 → Tier 2)

This directory contains tool wrappers for specialist agents that can be invoked by coordinators.

## Implementation Status

🔜 To be implemented in Phase 2 (Weeks 3-5)

## Tools

- `cv-content-specialist.tool.ts` - Wraps CVContentSpecialist as a tool
- `template-composition-specialist.tool.ts` - Wraps TemplateCompositionSpecialist as a tool
- `cv-review-specialist.tool.ts` - Wraps CVReviewSpecialist as a tool
- `profile-section-specialist.tool.ts` - Wraps ProfileSectionSpecialist as a tool
- `profile-import-specialist.tool.ts` - Wraps ProfileImportSpecialist as a tool
- `profile-analysis-specialist.tool.ts` - Wraps ProfileAnalysisSpecialist as a tool
- `index.ts` - Exports all specialist tools

## Pattern

Each specialist tool:
1. Uses `getCurrentTaskInput<AgentState>()` to access parent (coordinator) state
2. Invokes the specialist graph with query and context
3. Returns a `Command` object with artifacts and messages
