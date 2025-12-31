# Agent Architecture Testing System

A comprehensive 8-level testing framework for validating the hierarchical agent architecture across multiple LLM providers.

## Overview

This system progressively tests agent capabilities from basic tool binding to full hierarchical coordination:

**Test Levels:**
- **Level 1**: Tool Binding - Single tool binding and invocation
- **Level 2**: Toolkit Binding - Multiple tools (30+ tools per agent)
- **Level 3**: StateGraph - StateGraph + ToolNode pattern
- **Level 4**: Checkpointer - StateGraph + PostgreSQL checkpointer
- **Level 5**: Supervisor - Hierarchical supervisor pattern
- **Level 6**: Coordinator - Coordinator with Send pattern
- **Level 7**: Specialist - Specialist with ToolNode
- **Level 8**: Full Hierarchy - Complete 3-layer system

## Quick Start

### Run All Tests with All Providers

```bash
npm run test:agent
```

This will:
1. Run all 8 test levels
2. Test with every configured provider (OpenAI, Gemini, Anthropic, etc.)
3. Test both 'fast' and 'quality' model groups
4. Skip already passed tests (incremental testing)
5. Generate comprehensive reports in `backend/logs/test-reports/`

### Run Specific Test Level

```bash
# Run Level 8 (Full Hierarchy) only
npm run test:agent -- --level 8

# Run multiple levels
npm run test:agent -- --level 1,2,3

# Run Level 5 (Supervisor)
npm run test:agent -- --level 5
```

### Filter by Tool Category (Level 1 & 2 only)

```bash
# Test only hierarchical tools (Level 1)
npm run test:agent -- --level 1 --category hierarchical

# Test only hierarchical tools (Level 2)
npm run test:agent -- --level 2 --category hierarchical

# Test both levels with hierarchical tools
npm run test:agent -- --level 1,2 --category hierarchical

# Test CV writer tools
npm run test:agent -- --level 1 --category cv-writer

# Test profile builder tools
npm run test:agent -- --level 1 --category profile-builder

# Test template designer tools
npm run test:agent -- --level 1 --category template-designer

# Test profile state tools
npm run test:agent -- --level 1 --category profile-state
```

**Available Categories:**
- `hierarchical` - Routing, todo, and send-message tools for coordination
- `cv-writer` - CV generation and manipulation tools
- `profile-builder` - Profile data building tools
- `template-designer` - Template creation and styling tools
- `profile-state` - Profile state management tools

### Test with Specific Providers

```bash
# Run all levels with Gemini only
npm run test:agent -- --providers gemini

# Run Level 8 with Gemini
npm run test:agent -- --level 8 --providers gemini

# Run with multiple providers
npm run test:agent -- --providers gemini openai anthropic

# Run Level 7 with Chutes-GLM
npm run test:agent -- --level 7 --providers chutes-glm
```

### Force Retest (Ignore Passed Tests)

```bash
# Retest everything, even passed tests
npm run test:agent -- --no-skip

# Retest Level 8 with Gemini
npm run test:agent -- --level 8 --providers gemini --no-skip
```

### View Test State Statistics

```bash
# View statistics for all levels
npm run test:agent -- --view-state

# View statistics for specific level
npm run test:agent -- --view-state --level 8

# View statistics for multiple levels
npm run test:agent -- --view-state --level 5,6,7,8
```

### Get Help

```bash
npm run test:agent -- --help
```

## Common Usage Examples

```bash
# Test hierarchy tools on Gemini (Level 1 - individual tool binding)
npm run test:agent -- --level 1 --category hierarchical --providers gemini

# Test hierarchy tools on Gemini (Level 2 - toolkit binding)
npm run test:agent -- --level 2 --category hierarchical --providers gemini

# Test both Level 1 and 2 with hierarchical tools only
npm run test:agent -- --level 1,2 --category hierarchical --providers gemini

# Test all hierarchy tools with all providers
npm run test:agent -- --level 1,2 --category hierarchical

# Test CV writer tools with OpenAI
npm run test:agent -- --level 1 --category cv-writer --providers openai

# Test all supervisor/coordinator/specialist levels with Gemini
npm run test:agent -- --level 5,6,7,8 --providers gemini

# Test tool binding with all providers
npm run test:agent -- --level 1

# Force retest Level 8 with Gemini (ignore previous passes)
npm run test:agent -- --level 8 --providers gemini --no-skip

# View current test state for hierarchy level
npm run test:agent -- --view-state --level 8
```

## Output Reports

The system generates comprehensive reports automatically saved to `backend/logs/test-reports/level-{N}/`.

### Report Structure

Each test run generates a JSON report with:

```json
{
  "level": 8,
  "levelName": "Full Hierarchy Test",
  "timestamp": "2025-12-31T10:30:00.000Z",
  "totalTests": 20,
  "successCount": 18,
  "failureCount": 2,
  "skippedCount": 10,
  "successRate": "90.00%",
  "providerResults": {
    "gemini": { "success": 9, "failed": 1, "successRate": "90.00%" },
    "openai": { "success": 9, "failed": 1, "successRate": "90.00%" }
  },
  "results": [
    {
      "provider": "gemini",
      "modelGroup": "quality",
      "success": true,
      "duration": 2345,
      "timestamp": "2025-12-31T10:30:00.000Z",
      "supervisorWorks": true,
      "coordinatorWorks": true,
      "specialistWorks": true,
      "messagePassingWorks": true
    }
  ],
  "summary": {
    "commonErrors": {
      "ToolInvocationError": 2
    },
    "failedSubjects": ["hierarchy-test-1"],
    "failedProviders": []
  }
}
```

### Console Output

The test runner provides real-time progress:

```
🧪 Agent Architecture Testing - Unified Test Runner

📊 Running Level(s): 8
🔧 Providers: gemini
⏭️  Skip mode: (skipping passed tests)

======================================================================
Level 8: Full Hierarchy Test
======================================================================
Current state: 15 entries, 12 passed, 3 failed (80.00%)
Collecting test subjects...
Found 10 test subjects
Testing with 1 provider(s): gemini
Total possible tests: 10 subjects × 1 providers × 2 models = 20
Skip mode: ENABLED - will skip already passed tests

[1/20] Testing: hierarchy-test-1 with gemini/fast
  ✅ Success (2345ms)
[2/20] Testing: hierarchy-test-1 with gemini/quality
  ✅ Success (3456ms)
...

📊 Progress: 10/20 tests (5 skipped) | ✅ 8 | ❌ 2 | Success rate: 80.0%

======================================================================
Test run completed: 15 tests run, 5 skipped
Results: 13 passed, 2 failed
======================================================================
```

## Understanding Test Levels

### Level 1: Tool Binding
Tests individual tool binding and invocation with LLM providers. Validates:
- Schema validation (Zod schemas)
- Tool binding to LLM instances
- Basic tool invocation

### Level 2: Toolkit Binding
Tests binding multiple tools (30+ tools) to a single agent. Validates:
- Toolkit creation and binding
- Multiple tool availability
- Tool selection by LLM

### Level 3: StateGraph
Tests StateGraph + ToolNode pattern. Validates:
- Graph compilation
- State management
- Conditional edges
- ToolNode execution

### Level 4: Checkpointer
Tests StateGraph with PostgreSQL checkpointer. Validates:
- Checkpoint saving
- Checkpoint restoration
- Thread management
- State persistence

### Level 5: Supervisor
Tests hierarchical supervisor pattern. Validates:
- Routing tool functionality
- Todo list management
- System prompt acceptance
- Supervisor decision-making

### Level 6: Coordinator
Tests coordinator with Send pattern. Validates:
- Send command functionality
- Interrupt handling
- Message passing between nodes

### Level 7: Specialist
Tests specialist agents with ToolNode. Validates:
- Tool count and availability
- ToolNode execution
- Specialist-specific functionality

### Level 8: Full Hierarchy
Tests complete 3-layer hierarchical system. Validates:
- Supervisor → Coordinator → Specialist flow
- Message passing across all layers
- End-to-end functionality
- Complete system integration

## Understanding Error Types

### SchemaValidationError
- **Cause**: Invalid Zod schema definition
- **Fix**: Review and correct the schema in the tool file

### SchemaBindingError
- **Cause**: Schema format incompatible with provider's tool calling format
- **Fix**: Adjust schema to be compatible with all providers (avoid complex nested structures)

### LLMProviderError
- **Cause**: Provider not configured or API key missing
- **Fix**: Check `.env` file and ensure provider is properly configured

### InvocationError
- **Cause**: Runtime error during tool execution
- **Fix**: Review tool implementation and error handling

### GraphCompilationError
- **Cause**: StateGraph failed to compile
- **Fix**: Check graph structure, nodes, and edges

### CheckpointerError
- **Cause**: Failed to save or restore checkpoint
- **Fix**: Verify PostgreSQL connection and checkpoint table schema

### RoutingError
- **Cause**: Supervisor failed to route to correct agent
- **Fix**: Review routing logic and tool definitions

### MessagePassingError
- **Cause**: Failed to pass messages between hierarchy layers
- **Fix**: Check Send command implementation and node names

## Architecture

### Components

1. **TestOrchestratorService** (`test-orchestrator.service.ts`)
   - Orchestrates test execution across all 8 levels
   - Manages level-specific testers and state services
   - Provides unified interface for running tests

2. **BaseTesterService** (`base-tester.service.ts`)
   - Abstract base class for all test level services
   - Provides common test execution logic
   - Handles report generation

3. **BaseStateService** (`base-state.service.ts`)
   - Abstract base class for state management
   - Tracks test results and pass/fail status
   - Enables incremental testing (skip passed tests)
   - Persists state to YAML files

4. **Level-Specific Services**
   - Each level has its own tester and state service
   - Located in `levels/level-{N}-{name}/`
   - Implements level-specific test logic

### Testing Flow

```
1. TestOrchestrator receives command
   └─> Parse arguments (level, providers, skip mode)

2. For Each Level:
   └─> Load state from YAML file
   └─> Collect test subjects
   └─> For Each Subject:
       └─> For Each Provider:
           └─> For Each Model Group (fast/quality):
               └─> Check if should skip (based on state)
               └─> Run test
               └─> Record result to state
               └─> Save state (if autoSave enabled)

3. Generate Reports
   └─> Aggregate results
   └─> Calculate statistics
   └─> Save JSON report
   └─> Display console summary
```

### State Management

Each level maintains its own state file in `backend/logs/test-state/`:
- `level-1-state.yaml` - Tool Binding state
- `level-2-state.yaml` - Toolkit Binding state
- `level-3-state.yaml` - StateGraph state
- `level-4-state.yaml` - Checkpointer state
- `level-5-state.yaml` - Supervisor state
- `level-6-state.yaml` - Coordinator state
- `level-7-state.yaml` - Specialist state
- `level-8-state.yaml` - Full Hierarchy state

State files track:
- Test status (passed/failed)
- Last tested timestamp
- Error information
- Test/success/failure counts
- Full test results

### Incremental Testing

By default, the system skips already passed tests:
- Passed tests are skipped entirely
- Failed tests are retested after 24 hours
- Use `--no-skip` to force retest all

This enables:
- Fast iteration during development
- Efficient CI/CD integration
- Focus on fixing failures

## Common Issues & Solutions

### Issue: Level not implemented
**Solution**: Check implemented levels with `npm run test:agent -- --help`. Only Levels 1-8 are currently implemented.

### Issue: All providers failing for a level
**Solution**: Likely a fundamental issue with the level implementation. Check:
- Graph structure and compilation
- Node definitions
- Edge configurations
- State schema

### Issue: Specific provider failing
**Solution**: Provider-specific compatibility issue. Some providers have different capabilities:
- **Gemini**: May have stricter tool calling requirements
- **Anthropic**: Different message format handling
- **OpenAI**: Most permissive, good baseline
- **Chutes models**: May have limited tool calling support

### Issue: Checkpointer tests failing
**Solution**: Database connection or schema issue. Verify:
- PostgreSQL is running
- Checkpoint tables exist
- Database connection string is correct

### Issue: Hierarchy tests failing
**Solution**: Complex multi-layer issue. Debug progressively:
1. Test Level 5 (Supervisor) first
2. Then Level 6 (Coordinator)
3. Then Level 7 (Specialist)
4. Finally Level 8 (Full Hierarchy)

### Issue: Tests timing out
**Solution**: Increase timeout in test configuration or check for:
- Infinite loops in agent logic
- Blocked LLM API calls
- Database connection issues

## Best Practices

1. **Progressive Testing**: Test levels in order (1→8) to identify issues early
2. **Provider Baseline**: Test with OpenAI first as it's most permissive
3. **Incremental Development**: Use skip mode to focus on failures
4. **State Management**: Review state with `--view-state` before major test runs
5. **Targeted Testing**: Use specific levels and providers during development
6. **Full Validation**: Run all levels with all providers before deployment

## Integration with CI/CD

Add to your CI pipeline:

```yaml
# .github/workflows/test.yml
- name: Test Agent Architecture
  run: npm run test:agent
  working-directory: backend

# Or test specific critical levels
- name: Test Hierarchy
  run: npm run test:agent -- --level 5,6,7,8
  working-directory: backend
```

## Troubleshooting

### Script won't run
```bash
# Ensure dependencies are installed
cd backend
npm install

# Ensure database is running
docker-compose up -d

# Run migrations
npx prisma migrate dev
```

### No providers available
```bash
# Check .env file has API keys
cat backend/.env | grep API_KEY

# Verify LLM configuration
npm run dev
# Check logs for provider initialization
```

### State file corruption
```bash
# View state
npm run test:agent -- --view-state --level 8

# If corrupted, delete state file
rm backend/logs/test-state/level-8-state.yaml

# Rerun tests
npm run test:agent -- --level 8 --no-skip
```

## Available Providers

The system supports these providers (if configured in `.env`):
- **gemini** - Google Gemini models
- **openai** - OpenAI GPT models
- **anthropic** - Anthropic Claude models
- **chutes-glm** - Chutes GLM models
- **chutes-qwen** - Chutes Qwen models
- **chutes-deepseek** - Chutes DeepSeek models

Check which providers are configured:
```bash
npm run dev
# Look for "Initialized LLM providers" in logs
```

## Future Enhancements

- [ ] Parallel testing for faster execution
- [ ] Tool performance benchmarking
- [ ] Schema complexity analysis
- [ ] Automatic schema fixes for common issues
- [ ] Integration with monitoring systems
- [ ] Historical trend analysis
- [ ] Provider cost estimation per tool

## Contributing

When adding new tools:
1. Follow existing tool patterns
2. Use simple, flat schemas when possible
3. Test with `npm run debug:tool <tool-name>`
4. Ensure compatibility with all providers
5. Document any provider-specific quirks
