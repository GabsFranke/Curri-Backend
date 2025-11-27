# Unified Prompt System

A type-safe, modular system for building and managing system prompts for the hierarchical agent architecture.

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Quick Start](#quick-start)
- [Directory Structure](#directory-structure)
- [XML Tag Structure](#xml-tag-structure)
- [Component Composition](#component-composition)
- [API Reference](#api-reference)
- [Adding a New Agent](#adding-a-new-agent)
- [Examples](#examples)
- [Best Practices](#best-practices)
- [Testing](#testing)

## Overview

The unified prompt system provides a clean, maintainable foundation for building system prompts across the three-tier hierarchical agent architecture:

- **Supervisor**: Top-level orchestrator that delegates to coordinators
- **Coordinators**: Mid-level agents that plan workflows and delegate to specialists
- **Specialists**: Bottom-level agents that execute specific tasks using tools

### Key Features

- **Type-safe**: TypeScript ensures compile-time validation of agent names and configurations
- **Modular**: Reusable components shared across agents at multiple levels
- **Consistent**: XML + Markdown structure for all prompts
- **Maintainable**: Clear separation of shared vs agent-specific content
- **Testable**: Property-based tests ensure correctness across all agents

## Architecture

### Three-Level Component Composition

Prompts are composed from components at three levels:

1. **Shared Components** - Used by all or multiple agents
   - Core identity (Curri persona)
   - Unified voice principles
   - Common constraints
   - Conversation style

2. **Tier-Specific Components** - Used by all agents in a tier
   - Coordinator workflow patterns (todo management, delegation)
   - Specialist workflow patterns (task execution, routing)

3. **Agent-Specific Components** - Unique to one agent
   - Specific capabilities
   - Tool usage instructions
   - Examples

### Prompt Structure

Every agent prompt follows this consistent structure:

```xml
<identity>
[Who the agent is, its role in the system]
</identity>

<capabilities>
[What the agent CAN do - bulleted list]
</capabilities>

<constraints>
[What the agent CANNOT or SHOULD NOT do - bulleted list]
</constraints>

<context>
[System context: available data, user state, subscription tier]
</context>

<workflow>
[Step-by-step process for handling requests]
</workflow>

<tool_usage>
[When and how to use each available tool]
</tool_usage>

<output_format>
[Expected response structure and formatting rules]
</output_format>

<examples>
[2-3 concrete examples of input → reasoning → output]
</examples>
```

## Quick Start

### Building a Prompt

```typescript
import { buildPrompt } from './prompts';

// Build supervisor prompt
const supervisorPrompt = buildPrompt('supervisor');

// Build coordinator prompt
const documentCoordinatorPrompt = buildPrompt('application_coordinator');

// Build specialist prompt
const cvContentPrompt = buildPrompt('cv_content_specialist');
```

### Using in Agent Services

```typescript
import { buildPrompt } from '../prompts';

export class SupervisorService {
  private getSystemPrompt(): string {
    return buildPrompt('supervisor');
  }
  
  // Use the prompt with your LLM...
}
```

## Directory Structure

```
prompts/
├── index.ts                          # Main entry point, exports buildPrompt()
├── build-prompt.ts                   # Core buildPrompt() implementation
├── types.ts                          # TypeScript types and interfaces
├── xml-helpers.ts                    # XML tag wrapping utilities
├── compose-section.ts                # Section composition utilities
├── config-registry.ts                # Agent configuration registry
├── README.md                         # This file
│
├── shared/                           # Shared components (all agents)
│   ├── identity.ts                   # Curri identity, unified voice
│   ├── constraints.ts                # Common behavioral constraints
│   ├── output-format.ts              # Conversational output guidelines
│   ├── context.ts                    # System context information
│   └── index.ts                      # Exports all shared components
│
├── supervisor/                       # Supervisor-specific content
│   ├── config.ts                     # Supervisor configuration
│   └── sections/                     # Supervisor-specific sections
│       ├── identity.ts
│       ├── capabilities.ts
│       ├── constraints.ts
│       ├── context.ts
│       ├── workflow.ts
│       ├── tool-usage.ts
│       ├── output-format.ts
│       ├── examples.ts
│       └── index.ts
│
├── coordinators/                     # Coordinator-specific content
│   ├── shared/                       # Shared coordinator components
│   │   ├── workflow.ts               # Todo management, delegation
│   │   ├── capabilities.ts           # Common coordinator capabilities
│   │   └── index.ts
│   ├── application-coordinator/
│   │   ├── config.ts
│   │   └── sections/
│   │       └── [section files]
│   └── profiling-coordinator/
│       ├── config.ts
│       └── sections/
│           └── [section files]
│
└── specialists/                      # Specialist-specific content
    ├── shared/                       # Shared specialist components
    │   ├── workflow.ts               # Specialist execution patterns
    │   ├── capabilities.ts           # Common specialist capabilities
    │   └── index.ts
    ├── cv-content/
    │   ├── config.ts
    │   └── sections/
    │       └── [section files]
    ├── cv-review/
    │   ├── config.ts
    │   └── sections/
    │       └── [section files]
    └── [other specialists...]
```

## XML Tag Structure

### Purpose

XML tags provide:
- **Structure**: Clear boundaries between prompt sections
- **Parseability**: LLMs can better understand section purposes
- **Consistency**: Uniform format across all agents
- **Maintainability**: Easy to identify and update specific sections

### Tag Definitions

| Tag | Purpose | Content Type |
|-----|---------|--------------|
| `<identity>` | Define who the agent is and its role | Markdown text |
| `<capabilities>` | List what the agent can do | Markdown bulleted list |
| `<constraints>` | Specify what the agent should not do | Markdown bulleted list |
| `<context>` | Provide system context and state | Markdown text |
| `<workflow>` | Define step-by-step process | Markdown numbered list |
| `<tool_usage>` | Explain when/how to use tools | Markdown text with examples |
| `<output_format>` | Specify response formatting | Markdown text |
| `<examples>` | Provide concrete examples | Markdown code blocks |

### Section Ordering

Sections always appear in this order (enforced by `wrapInXML()`):
1. Identity
2. Capabilities
3. Constraints
4. Context
5. Workflow
6. Tool Usage
7. Output Format
8. Examples

## Component Composition

### How Composition Works

Each section can be built from multiple components at different levels:

```typescript
// Example: Building the identity section for CV Content Specialist

// 1. Shared component (used by all agents)
import { CURRI_IDENTITY, UNIFIED_VOICE } from '../../shared/identity';

// 2. Tier-specific component (used by all specialists)
const SPECIALIST_IDENTITY_SUFFIX = `You are a specialist agent focused on executing specific tasks.`;

// 3. Agent-specific component (unique to CV Content Specialist)
export const CV_CONTENT_IDENTITY = `
${CURRI_IDENTITY}

${UNIFIED_VOICE}

${SPECIALIST_IDENTITY_SUFFIX}

## Your Specific Role

You are the CV Content Specialist. Your role is to generate tailored, compelling CV content optimized for specific job opportunities.
`;
```

### Composition Strategy

**Maximum Reuse**:
- Common instructions written once in shared components
- Changes to shared components automatically propagate to all agents

**Easy Updates**:
- Update a shared component → all agents reflect the change
- Update a tier component → all agents in that tier reflect the change
- Update an agent component → only that agent changes

**Flexibility**:
- Agents can override shared components if needed
- Agents can extend tier components with specific details
- Clear precedence: agent-specific > tier-specific > shared

**Maintainability**:
- Clear separation of concerns
- Easy to find where content is defined
- Reduced duplication

## API Reference

### Main API

#### `buildPrompt(agentName: AgentName): string`

Builds a complete system prompt for the specified agent.

**Parameters:**
- `agentName` - The name of the agent (type-safe, must be a valid `AgentName`)

**Returns:**
- Complete system prompt string with XML structure

**Throws:**
- `Error` if the agent configuration is not found

**Example:**
```typescript
const prompt = buildPrompt('supervisor');
```

### Types

#### `AgentName`

Valid agent names in the hierarchical system:

```typescript
type AgentName =
  | 'supervisor'
  | 'application_coordinator'
  | 'profiling_coordinator'
  | 'cv_content_specialist'
  | 'cv_review_specialist'
  | 'document_metadata_specialist'
  | 'profile_analysis_specialist'
  | 'profile_import_specialist'
  | 'profile_metadata_specialist'
  | 'profile_section_specialist'
  | 'template_composition_specialist';
```

#### `AgentTier`

Agent tier classification:

```typescript
type AgentTier = 'supervisor' | 'coordinator' | 'specialist';
```

#### `AgentPromptConfig`

Configuration for an agent's prompt:

```typescript
interface AgentPromptConfig {
  name: AgentName;
  tier: AgentTier;
  title: string;
  purpose: string;
  sections: AgentPromptSections;
}
```

#### `AgentPromptSections`

All sections of an agent prompt:

```typescript
interface AgentPromptSections {
  identity: string;
  capabilities: string;
  constraints: string;
  context: string;
  workflow: string;
  tool_usage: string;
  output_format: string;
  examples: string;
}
```

### Utility Functions

#### `wrapInTag(tagName: string, content: string): string`

Wraps content in an XML tag.

**Example:**
```typescript
wrapInTag('identity', 'You are Curri')
// Returns: '<identity>\nYou are Curri\n</identity>'
```

#### `createSection(tagName: string, title: string, content: string): string`

Creates a complete prompt section with XML tags. (The `title` parameter is used by `wrapInXML` but not included in the final output per recent optimization).

**Example:**
```typescript
createSection('identity', 'Identity', 'You are Curri')
// Returns:
// <identity>
// You are Curri
// </identity>
```

#### `wrapInXML(sections: Record<string, string>): string`

Wraps composed sections in complete XML structure with proper ordering.

## Adding a New Agent

Follow these steps to add a new agent to the system:

### 1. Update Types

Add the agent name to the `AgentName` type in `types.ts`:

```typescript
export type AgentName =
  | 'supervisor'
  | 'application_coordinator'
  // ... existing agents
  | 'my_new_specialist';  // Add your agent here
```

### 2. Create Directory Structure

Create the agent's directory and section files:

```
specialists/my-new-specialist/
├── config.ts
└── sections/
    ├── identity.ts
    ├── capabilities.ts
    ├── constraints.ts
    ├── context.ts
    ├── workflow.ts
    ├── tool-usage.ts
    ├── output-format.ts
    ├── examples.ts
    └── index.ts
```

### 3. Define Sections

Create each section file, composing from shared and tier-specific components:

```typescript
// sections/identity.ts
import { CURRI_IDENTITY, UNIFIED_VOICE } from '../../../shared/identity';
import { SPECIALIST_WORKFLOW } from '../../shared/workflow';

export const MY_NEW_SPECIALIST_IDENTITY = `
${CURRI_IDENTITY}

${UNIFIED_VOICE}

## Your Specific Role

You are the [Name] Specialist. Your role is to [specific purpose].
`;
```

### 4. Create Configuration

Define the agent configuration in `config.ts`:

```typescript
import { AgentPromptConfig } from '../../types';
import {
  MY_NEW_SPECIALIST_IDENTITY,
  MY_NEW_SPECIALIST_CAPABILITIES,
  // ... other imports
} from './sections';

export const MY_NEW_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'my_new_specialist',
  tier: 'specialist',
  title: 'My New Specialist',
  purpose: 'Brief description of purpose',
  sections: {
    identity: MY_NEW_SPECIALIST_IDENTITY,
    capabilities: MY_NEW_SPECIALIST_CAPABILITIES,
    constraints: MY_NEW_SPECIALIST_CONSTRAINTS,
    context: MY_NEW_SPECIALIST_CONTEXT,
    workflow: MY_NEW_SPECIALIST_WORKFLOW,
    tool_usage: MY_NEW_SPECIALIST_TOOL_USAGE,
    output_format: MY_NEW_SPECIALIST_OUTPUT_FORMAT,
    examples: MY_NEW_SPECIALIST_EXAMPLES,
  },
};
```

### 5. Register Configuration

Register the configuration in `config-registry.ts`:

```typescript
import { MY_NEW_SPECIALIST_CONFIG } from './specialists/my-new-specialist/config';

// In the initialization block
registerAgentConfig(MY_NEW_SPECIALIST_CONFIG);
```

### 6. Use the Agent

Now you can build prompts for your new agent:

```typescript
const prompt = buildPrompt('my_new_specialist');
```

### 7. Add Tests

Add tests to verify your agent's prompt structure:

```typescript
describe('My New Specialist Prompt', () => {
  it('should build prompt successfully', () => {
    const prompt = buildPrompt('my_new_specialist');
    expect(prompt).toContain('<identity>');
    expect(prompt).toContain('My New Specialist');
  });
});
```

## Examples

### Example 1: Well-Formed Supervisor Prompt

```typescript
const supervisorPrompt = buildPrompt('supervisor');

// Output structure:
// <identity>
//
// You are Curri, an AI-powered CV builder assistant.
// Speak as one unified assistant - never mention internal agents...
// 
// </identity>
//
// <capabilities>
//
// - Understand user needs and intent
// - Delegate to appropriate coordinators
// ...
// </capabilities>
//
// [... other sections ...]
```

### Example 2: Coordinator with Shared Components

```typescript
// coordinators/application-coordinator/sections/workflow.ts
import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

export const APPLICATION_COORDINATOR_WORKFLOW = `
${COORDINATOR_WORKFLOW}

## Document-Specific Steps

1. Analyze the document-related request
2. Create child todos for CV generation, review, or metadata tasks
3. Delegate to appropriate document specialists
4. Track progress and coordinate between specialists
5. Summarize results for the user
`;
```

### Example 3: Specialist with Multiple Component Levels

```typescript
// specialists/cv-content/sections/capabilities.ts
import { SPECIALIST_CAPABILITIES } from '../../shared/capabilities';

export const CV_CONTENT_CAPABILITIES = `
${SPECIALIST_CAPABILITIES}

## Specific Capabilities

- Analyze job descriptions to identify key requirements
- Generate tailored CV sections (summary, experience, skills)
- Optimize content for ATS and human readers
- Adapt tone and style to match job requirements
- Use profile data to create compelling narratives
`;
```

## Best Practices

### Writing Prompt Content

1. **Be Clear and Imperative**
   - Use direct language: "You are...", "You should...", "Never..."
   - Avoid ambiguity: "might", "could", "possibly"

2. **Use Structured Lists**
   - Capabilities: bulleted lists of what the agent CAN do
   - Constraints: bulleted lists of what the agent SHOULD NOT do
   - Workflow: numbered steps in order

3. **Provide Concrete Examples**
   - Show input → reasoning → output
   - Use realistic scenarios
   - Include edge cases

4. **Maintain Consistency**
   - Use shared components for common instructions
   - Follow the same voice and tone across agents
   - Keep section structure consistent

### Component Organization

1. **Shared Components**
   - Put truly universal content in `shared/`
   - Keep shared components focused and single-purpose
   - Document what each shared component is for

2. **Tier Components**
   - Put tier-wide patterns in `coordinators/shared/` or `specialists/shared/`
   - Focus on workflow and behavioral patterns
   - Make them composable with agent-specific content

3. **Agent Components**
   - Keep agent-specific details in agent directories
   - Compose from shared and tier components
   - Add only what's unique to that agent

### Code Quality

1. **Add JSDoc Comments**
   - Document all exported functions
   - Explain parameters and return values
   - Provide usage examples

2. **Use TypeScript Strictly**
   - Leverage type safety for agent names
   - Define interfaces for all configurations
   - Avoid `any` types

3. **Write Tests**
   - Test XML structure consistency
   - Test component composition
   - Test all agents build successfully

## Exporting Prompts for Debugging

The `export-agent-prompt` script allows you to export complete system prompts to markdown files for debugging, documentation, and analysis purposes.

### Usage

```bash
# Export a specific agent's prompt
npm run export-prompt <agent_name>

# Examples
npm run export-prompt supervisor
npm run export-prompt application_coordinator
npm run export-prompt cv_content_specialist

# List all available agents
npm run export-prompt -- --list

# Export all agent prompts at once
npm run export-prompt -- --all

# Show help
npm run export-prompt -- --help
```

### Output

Exported files are saved to `backend/prompts-output/<agent_name>-prompt.md` with the following information:

- **Metadata**: Agent name, generation timestamp
- **Statistics**: Line count, character count, token counts for OpenAI, Claude, and Gemini
- **Full Prompt**: Complete system prompt in XML format

### Token Counting

The script provides accurate token counts for different LLM providers:

- **OpenAI**: Uses tiktoken with `gpt-5` model encoding
- **Claude**: Uses similar tokenization to OpenAI (cl100k_base)
- **Gemini**: Uses official Google Generative AI API for accurate counting (requires `GOOGLE_API_KEY` or `GEMINI_API_KEY` in environment)

### Example Output

```markdown
# Agent System Prompt: supervisor

**Generated:** 2025-11-25T10:30:00.000Z  
**Agent Name:** `supervisor`

## Statistics

| Metric | Value |
|--------|-------|
| Lines | 245 |
| Characters | 8,432 |
| Tokens (OpenAI) | 2,108 |
| Tokens (Claude) | 2,108 |
| Tokens (Gemini) | 1,792 |

---

## System Prompt

\`\`\`xml
<identity>
...
</identity>
\`\`\`
```

### Use Cases

- **Debugging**: Review the complete prompt sent to LLMs
- **Documentation**: Generate documentation for agent behaviors
- **Analysis**: Compare token usage across different agents
- **Optimization**: Identify opportunities to reduce prompt size
- **Version Control**: Track prompt changes over time

## Testing

### Unit Tests

Test individual functions and components:

```typescript
describe('buildPrompt', () => {
  it('should build supervisor prompt', () => {
    const prompt = buildPrompt('supervisor');
    expect(prompt).toContain('<identity>');
    expect(prompt).toContain('</identity>');
  });
});
```

### Property-Based Tests

Test universal properties across all agents:

```typescript
describe('All Agent Prompts', () => {
  const allAgents: AgentName[] = [
    'supervisor',
    'application_coordinator',
    // ... all agents
  ];

  it('should have all required XML sections', () => {
    allAgents.forEach(agentName => {
      const prompt = buildPrompt(agentName);
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('<capabilities>');
      // ... test all sections
    });
  });
});
```

### Running Tests

```bash
# Run all prompt system tests
npm test -- prompts

# Run specific test file
npm test -- build-prompt.spec.ts

# Run with coverage
npm test -- --coverage prompts
```

## Troubleshooting

### Common Issues

**Issue**: TypeScript error "Type 'string' is not assignable to type 'AgentName'"

**Solution**: Make sure you're using a valid agent name from the `AgentName` type. Check `types.ts` for the complete list.

---

**Issue**: "Agent configuration not found" error

**Solution**: Ensure the agent configuration is registered in `config-registry.ts`.

---

**Issue**: Empty sections in generated prompt

**Solution**: Check that all section constants are properly exported from the agent's `sections/index.ts` file.

---

**Issue**: Shared component changes not appearing

**Solution**: Verify that the agent's section files are importing and using the shared components correctly.

## Contributing

When contributing to the prompt system:

1. Follow the established directory structure
2. Add JSDoc comments to all exported functions
3. Write tests for new functionality
4. Update this README if adding new features
5. Ensure TypeScript compilation succeeds
6. Run the test suite before submitting

## License

Internal use only - part of the Curri application.
