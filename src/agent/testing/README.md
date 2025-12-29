# Tool Debugging System

A comprehensive testing framework for debugging all 200+ agent tools across multiple LLM providers.

## Overview

This system helps identify and troubleshoot:
- **Schema validation issues**: Zod schema problems that prevent tool binding
- **Provider-specific failures**: Tools that work with some providers but not others
- **Binding errors**: Issues when binding tools to LLM instances
- **Invocation problems**: Runtime errors during tool execution

## Quick Start

### Test All Tools with All Providers

```bash
npm run debug:tools
```

This will:
1. Discover all 109+ tool files
2. Test each tool with every available provider (OpenAI, Gemini, Anthropic, etc.)
3. Test both 'fast' and 'quality' model groups
4. Generate comprehensive reports in `backend/logs/tool-debug/`

### Test Specific Tool Categories

```bash
# Test only CV Writer tools
npm run debug:tools:cv

# Test only Profile Builder tools
npm run debug:tools:profile

# Test only Template Designer tools
npm run debug:tools:template

# Test only Profile State tools
npm run debug:tools:state
```

### Test with Specific Providers

```bash
# Test all tools with only Gemini
npm run debug:tools:gemini

# Test all tools with only Chutes-GLM
npm run debug:tools:glm

# Test all tools with only Chutes-Qwen
npm run debug:tools:qwen

# Test all tools with only DeepSeek
npm run debug:tools:deepseek

# Test with multiple specific providers
npm run debug:tools -- --providers gemini chutes-glm

# Test category with specific provider
npm run debug:tools cv-writer --providers gemini

# Get help
npm run debug:tools -- --help
```

### Debug a Single Tool

```bash
# Test with all providers
npm run debug:tool update-about-me

# Test with specific provider
npm run debug:tool create-template gemini

# Test with OpenAI
npm run debug:tool add-experience-item openai
```

## Output Reports

The system generates comprehensive reports automatically saved to `backend/logs/tool-debug/`. See [REPORTING.md](./REPORTING.md) for complete details.

### 1. JSON Report (`tool-debug-report-*.json`)

Complete test results with detailed information for programmatic analysis.

```json
{
  "timestamp": "2025-12-28T10:30:00.000Z",
  "totalTools": 109,
  "totalTests": 1090,
  "successCount": 980,
  "failureCount": 110,
  "providerResults": {
    "openai": { "success": 200, "failed": 18 },
    "gemini": { "success": 195, "failed": 23 },
    "anthropic": { "success": 198, "failed": 20 }
  },
  "results": [
    {
      "toolName": "update-about-me",
      "toolFile": "/path/to/tool.ts",
      "provider": "openai",
      "modelGroup": "quality",
      "success": true,
      "schemaValidation": true,
      "bindingSuccess": true,
      "invocationSuccess": true,
      "duration": 1234
    }
  ],
  "summary": {
    "commonErrors": {
      "SchemaBindingError": 45,
      "InvocationError": 30,
      "LLMProviderError": 15
    },
    "failedTools": ["tool-a", "tool-b"],
    "failedProviders": ["provider-x"]
  }
}
```

### 2. Summary Report (`tool-debug-report-*-summary.txt`)

Human-readable summary:

```
Tool Debugging Report - 2025-12-28T10:30:00.000Z
============================================================

Total Tools: 109
Total Tests: 1090
Success: 980 (89.91%)
Failures: 110 (10.09%)

Provider Results:
------------------------------------------------------------
openai: 200/218 (91.74%) successful
gemini: 195/218 (89.45%) successful
anthropic: 198/218 (90.83%) successful

Common Error Types:
------------------------------------------------------------
SchemaBindingError: 45 occurrences
InvocationError: 30 occurrences
LLMProviderError: 15 occurrences

Failed Tools (25):
------------------------------------------------------------
- update-complex-section
- add-nested-item
...
```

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

### InstantiationError
- **Cause**: Failed to create tool instance (missing dependencies, constructor issues)
- **Fix**: Check tool constructor and required dependencies

## Architecture

### Components

1. **ToolDebuggerService** (`tool-debugger.service.ts`)
   - Core service that orchestrates tool testing
   - Discovers tools dynamically from filesystem
   - Instantiates tools with mock dependencies
   - Tests binding and invocation with each provider
   - Generates comprehensive reports

2. **Debug Scripts**
   - `debug-tools.ts`: Tests all tools or specific categories
   - `debug-single-tool.ts`: Detailed debugging for individual tools

3. **ToolDebuggerModule** (`tool-debugger.module.ts`)
   - NestJS module that provides all required dependencies

### Testing Flow

```
1. Discover Tool Files
   └─> Scan src/agent/tools directory recursively
   └─> Filter *.tool.ts files (exclude specs)

2. For Each Tool:
   └─> Instantiate with mock dependencies
   └─> Validate schema
   └─> For Each Provider:
       └─> Get LLM instance
       └─> Bind tool to LLM
       └─> Invoke with "Hi" message
       └─> Record results

3. Generate Reports
   └─> Aggregate results
   └─> Identify patterns
   └─> Save JSON and text reports
```

## Mock Dependencies

The debugger uses mock dependencies to instantiate tools:

- **Mock User ID**: `test-user-id`
- **Mock Session ID**: `test-session-id`
- **Real Services**: CvService, ProfileVersionService, TemplatesService (with test database)
- **Mock Queue**: CvOperationQueueService (in-memory)

## Common Issues & Solutions

### Issue: Tool not found
**Solution**: Ensure tool file ends with `.tool.ts` and is in `src/agent/tools/`

### Issue: All providers failing for a tool
**Solution**: Likely a schema issue. Check Zod schema definition for:
- Complex nested objects
- Circular references
- Invalid type definitions

### Issue: Specific provider failing
**Solution**: Provider-specific schema compatibility issue. Some providers have stricter requirements:
- **Gemini**: Requires simpler schemas, avoid deep nesting
- **Anthropic**: Strict about required vs optional fields
- **OpenAI**: Most permissive, good baseline

### Issue: Invocation timeout
**Solution**: Increase timeout in LlmProxyService configuration

## Best Practices

1. **Run before deployment**: Test all tools before pushing changes
2. **Test new tools**: Run single tool debug when creating new tools
3. **Provider compatibility**: Test with all providers, not just OpenAI
4. **Schema simplicity**: Keep schemas simple and flat when possible
5. **Review reports**: Check reports for patterns in failures

## Integration with CI/CD

Add to your CI pipeline:

```yaml
# .github/workflows/test.yml
- name: Test Agent Tools
  run: npm run debug:tools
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
npm run start:dev
# Check logs for provider initialization
```

### Permission errors on reports
```bash
# Ensure logs directory exists and is writable
mkdir -p backend/logs/tool-debug
chmod 755 backend/logs/tool-debug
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
