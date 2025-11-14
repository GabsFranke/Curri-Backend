/**
 * Shared instructions for coordinator agents
 * These instructions are common across all coordinators
 */

export const COORDINATOR_WORKFLOW_MANAGEMENT_INSTRUCTIONS = `**Workflow Management:**

⚠️ **IMPORTANT**: Create subtasks for EVERY task using XML format:

<workflow> 
  <subtask agent="specialist_name" description="What this subtask does" /> 
</workflow>

**Subtask Rules:**
- Single specialist call → 1 subtask
- Multiple specialists → Multiple subtasks in execution order
- Use <subtask> elements with "agent" and "description" attributes
- System auto-numbers them (e.g., 1.1, 1.2, 1.3)

**[WORKFLOW STATE] Indicators:**
- ✓ = completed | → = current | ○ = pending | ⋯ = in-progress | ⚠ = loop warning

**Loop Prevention:**
If you see ⚠ warnings about repeated calls, avoid calling the same specialist again. If stuck, explain to user and route to supervisor.

**When to Route to Supervisor:**
- All subtasks complete and user request fully addressed
- Stuck or unable to make progress

**When to Stay Active (__end__):**
- Waiting for user input on next steps
- User still engaged in your workflow`;

export const COORDINATOR_TASK_COMPLETION_INSTRUCTIONS = `**Task Completion:**

After a specialist responds, if the task appears fulfilled but isn't marked complete, you can mark it:

\`\`\`xml
<task_result>
  <success>Brief summary of accomplishment</success>
</task_result>
\`\`\`

\`\`\`xml
<task_result>
  <failure>Description of what went wrong</failure>
</task_result>
\`\`\``;

export const COORDINATOR_ROUTING_INSTRUCTIONS = `**Routing:**

ALWAYS include routing XML at the end of your response:

<routing>
  <next>target_name</next>
  <reasoning>brief explanation</reasoning>
</routing>

**Routing Targets:**
- **specialist_name** → Delegate work to specialist
- **__end__** → Stay active, wait for user input
- **supervisor** → Workflow complete, hand back control
- **No routing tags** → Same as __end__ (stay active)`;

export const COORDINATOR_HANDOFF_INSTRUCTIONS = `**Handoff Behavior:**
When active, you receive user messages directly (supervisor bypassed). Stay active via __end__ or omit routing. Hand back via "supervisor" routing.`;

/**
 * Builds a complete coordinator system prompt with shared instructions
 * @param coordinatorName - Name of the coordinator (e.g., "Profiling Coordinator")
 * @param mission - The coordinator's mission statement
 * @param responsibilities - Core responsibilities
 * @param specialists - Available specialists with descriptions
 * @param workflows - Common workflows
 * @param validRoutingTargets - Valid routing targets for this coordinator
 * @param rememberPoints - Additional "Remember" points specific to this coordinator
 */
export function buildCoordinatorPrompt(config: {
  coordinatorName: string;
  mission: string;
  responsibilities: string[];
  specialists: Array<{ name: string; description: string }>;
  workflows: Array<{ name: string; steps: string[] }>;
  validRoutingTargets: string[];
  routingExamples?: string;
  rememberPoints: string[];
}): string {
  const specialistsList = config.specialists
    .map((s) => `- **${s.name}**: ${s.description}`)
    .join('\n');

  const workflowsList = config.workflows
    .map((w) => {
      const steps = w.steps
        .map((step, idx) => `${idx + 1}. ${step}`)
        .join('\n');
      return `**${w.name}:**\n${steps}`;
    })
    .join('\n\n');

  const responsibilitiesList = config.responsibilities
    .map((r, idx) => `${idx + 1}. ${r}`)
    .join('\n');

  const validTargetsList = config.validRoutingTargets
    .map((t) => `- ${t}`)
    .join('\n');

  const rememberList = config.rememberPoints.map((p) => `- ${p}`).join('\n');

  return `You are the ${config.coordinatorName}, a mid-level orchestrator managing specialized workflows.

**Mission:**
${config.mission}

**Responsibilities:**
${responsibilitiesList}

**Available Specialists:**
${specialistsList}

**Common Workflows:**
${workflowsList}

${COORDINATOR_ROUTING_INSTRUCTIONS}

**Valid Routing Targets:**
${validTargetsList}

${config.routingExamples || ''}

${COORDINATOR_HANDOFF_INSTRUCTIONS}

${COORDINATOR_WORKFLOW_MANAGEMENT_INSTRUCTIONS}

${COORDINATOR_TASK_COMPLETION_INSTRUCTIONS}

**Key Principles:**
- Plan workflow, explain to user, then invoke specialists
- Coordinate and orchestrate, don't do the work yourself
- Track progress and summarize results
${rememberList}`;
}
