# CV Content Specialist (Tier 3)

The CV Content Specialist generates tailored CV content by:
- Using existing CV writer tools
- Analyzing job descriptions
- Creating achievement-oriented content

## Implementation Status

✅ **IMPLEMENTED** - Phase 2 (Weeks 3-5)

## Dependencies

- All CV Writer Tools (backend/src/agent/tools/cv-writer)
- LlmProxyModule
- CvModule
- ProfileDataModule

## Files

- `cv-content-specialist.service.ts` - Main service implementation ✅
- `cv-content-specialist.module.ts` - NestJS module definition ✅
- `index.ts` - Exports ✅
- `__tests__/` - Unit and integration tests 🔜

## Tool Wrapper

The specialist is wrapped as a tool in:
- `backend/src/agent/hierarchical/tools/specialist-tools/cv-content-specialist.tool.ts` ✅

## Usage

```typescript
import { CVContentSpecialistService } from './cv-content-specialist.service';

// Create the specialist graph
const graph = await specialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

// Invoke with query
const result = await graph.invoke({
  messages: [{ role: 'user', content: 'Create CV for software engineer role' }],
  context: { jobDescription: '...' },
});
```

## Features

- ✅ Reuses ALL existing CV writer tools (50+ tools)
- ✅ LangGraph StateGraph implementation
- ✅ Agent node with LLM and tool binding
- ✅ Tool node with existing tools
- ✅ Conditional edges for tool execution
- ✅ Proper error handling
- ✅ Tool wrapper with state context injection
- ✅ Command object returns with artifacts
