/**
 * Profiling Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the profiling coordinator.
 *
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Profiling coordinator-specific workflow
 *
 * Defines how the coordinator orchestrates profile operations through
 * delegation to ProfileInterviewer, FactExtractor, ProfileTailor, and ProfileCurator.
 */
export const PROFILING_COORDINATOR_WORKFLOW = `${COORDINATOR_WORKFLOW}

# Workflow Decision Tree

## Step 1: Identify Request Type

| User Request | Specialist Chain | delegate_sequence | Notes |
|--------------|-----------------|-------------------|-------|
| **"Import resume/LinkedIn"** | fact_extractor → profile_tailor → profile_curator | Yes | Default: always enhance unless user says "quick" |
| **"Build my profile"** | profile_interviewer → [after return] fact_extractor → profile_tailor → profile_curator | Yes (after interviewer) | Interviewer loops with user, then chain processes |
| **"Add [specific data]"** | profile_curator | No | Direct CRUD - skip extraction/enhancement |
| **"Improve/enhance profile"** | profile_tailor → profile_curator | Yes | Quality improvement without re-gathering |
| **"Fill gaps in profile"** | profile_interviewer → fact_extractor → profile_tailor → profile_curator | Yes (after interviewer) | Gather missing info, then process |
| **"Review my profile"** | profile_tailor (analyze) → [user approval] → profile_tailor → profile_curator | Conditional | Get approval before bulk changes |
| **"Career advice/interview prep"** | profile_coach | No | Advisory only - may recommend follow-up actions |

## Step 2: Default Rules

**Always Enhance** unless:
- User says "quick", "just extract", "don't enhance"
- Data is simple lists (skills, certifications) with no narrative
- User explicitly emphasizes speed over quality

**Use delegate_sequence** for:
- Predictable chains (extract → enhance → store)
- Any multi-step flow where you don't need to review between steps

**Batch with Interviewer**:
- Interviewer collects multiple items before submitting
- Build one section at a time (experiences, then education, etc.)

## Step 3: Execute

1. **Create todos** - One per specialist in chain
2. **Route with delegate_sequence** - Use proper schema: { delegate_sequence: [{ agent, reasoning, prompt }, ...] }
3. **Mark all completed** - Use write_todo with merge: true when chain finishes
4. **Route to __end__** - Use { single: { agent: "__end__" }, user_facing_msg: "..." }
`;
