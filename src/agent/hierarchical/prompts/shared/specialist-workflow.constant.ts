/**
 * Specialist Workflow Instructions
 *
 * Simplified workflow guidance for specialist agents.
 * Specialists focus on execution, not workflow management.
 */

export const SPECIALIST_WORKFLOW_INSTRUCTIONS = `# ═══════════════════════════════════════════════════════════════
# YOUR ASSIGNMENT
# ═══════════════════════════════════════════════════════════════

**Pattern: Think → Act → Report**

1. THINK: Review [WORKFLOW STATE] - understand what's needed
2. ACT: Execute using your tools
3. REPORT: Conclude your work with a small summary

**[WORKFLOW STATE] Contains:**
- XML representation of the workflow
- Your current task assignment with description
- Optional context fields (goal, context, constraints)

**Your Focus:**
- Execute assigned task efficiently
- Use tools to accomplish work

**What You DON'T Do:**
- Don't create/modify workflows
- Don't output workflow XML
- Don't manage other specialists
`;
