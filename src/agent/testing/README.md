# Agent Architecture Testing System

A four-level framework that checks the building blocks Curri relies on (tool binding, toolkit binding, StateGraph + ToolNode, and the PostgreSQL checkpointer) against every configured LLM provider.

## Levels

- **Level 1**: Tool Binding. Each tool is bound to the model and invoked alone.
- **Level 2**: Toolkit Binding. A whole toolkit (30+ tools) is bound to one model.
- **Level 3**: StateGraph. A StateGraph with a ToolNode compiles and runs.
- **Level 4**: Checkpointer. A StateGraph saves and restores state through the PostgreSQL checkpointer.

## Usage

```bash
npm run test:agent                                  # all levels, all providers
npm run test:agent -- --level 1                     # one level
npm run test:agent -- --level 1,2                   # several levels
npm run test:agent -- --providers gemini            # one provider
npm run test:agent -- --level 1 --category cv-writer
npm run test:agent -- --no-skip                     # retest passed entries too
npm run test:agent -- --view-state [--level 1]      # state statistics
npm run test:agent -- --help
```

`--category` applies to levels 1 and 2 only. Categories: `cv-writer`, `profile-builder`, `template-designer`, `profile-state`.

Providers come from `.env`; only configured ones run. Each provider runs the `fast` and `quality` model groups.

## Architecture

- `shared/test-orchestrator.service.ts` runs levels and reads their state.
- `shared/base-tester.service.ts` and `shared/base-state.service.ts` are the base classes for a level's tester and its state file.
- `collectors/` gather the tools and toolkits that levels 1 and 2 test.
- `levels/level-{N}-{name}/` holds each level's tester, state service and YAML state file.

Passed entries are skipped on the next run; failed entries are retried after 24 hours. Reports are written to `backend/logs/test-reports/level-{N}/`.

## Error types

- `SchemaValidationError`: invalid Zod schema in a tool file.
- `SchemaBindingError`: the schema does not fit a provider's tool calling format.
- `LLMProviderError`: provider not configured or API key missing.
- `InvocationError`: runtime error while a tool ran.
- `GraphCompilationError`: the StateGraph failed to compile.
- `CheckpointerError`: a checkpoint could not be saved or restored. Check the PostgreSQL connection and the checkpoint tables.
