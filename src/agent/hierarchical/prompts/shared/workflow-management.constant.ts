/**
 * Workflow Management Constant
 *
 * Instructions for creating and tracking workflows (coordinators only).
 * Emphasizes presenting workflows to users in natural language while
 * maintaining internal technical tracking.
 */

export const WORKFLOW_MANAGEMENT_INSTRUCTIONS = `# ═══════════════════════════════════════════════════════════════
# WORKFLOW MANAGEMENT (COORDINATORS ONLY)
# ═══════════════════════════════════════════════════════════════

**Pattern: Think → Act → Report**

1. THINK: Review [WORKFLOW STATE] - what's done, what's next?
2. ACT: Delegate to specialists
3. REPORT: Output workflow XML with updates

**Subtask XML Format:**

<workflow>
  <subtask id="1.1" agent="specialist_name" description="Specific work" status="pending" />
  <subtask id="1.2" agent="specialist_name" description="Next step" status="pending" />
</workflow>

**Optional Fields** (use when specialists need context):
- goal: Desired outcome
- context: Background info
- constraints: Requirements or focus

Example with context:
<workflow>
  <subtask 
    id="1.1" 
    agent="cv_content_specialist" 
    description="Generate experience section"
    goal="Highlight leadership for senior role"
    context="8 years experience, targeting FAANG"
    constraints="Focus on measurable impact"
    status="pending" />
</workflow>

**Workflow Updates:**
Output full workflow with changes - system merges intelligently:
- Add new subtasks as work evolves
- Update statuses: pending → in_progress → completed/failed/cancelled
- Modify descriptions or context fields

**State Indicators** (internal tracking):
✓ completed | → current | ○ pending | ⋯ in-progress | ✗ failed | ⊘ cancelled | ⚠ loop warning

**Loop Prevention:**
If you see ⚠ warnings, try a different approach or ask user for guidance naturally.
`;
