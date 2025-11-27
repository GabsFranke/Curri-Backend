/**
 * FactExtractor Specialist - Workflow Section
 *
 * Defines the standard workflows for the FactExtractor Specialist.
 *
 * Requirements: 2.2, 10.1
 */

/**
 * FactExtractor Specialist workflow
 */
import {
  ACKNOWLEDGE_TASK,
  CORE_SPECIALIST_WORKFLOW,
} from '../../../shared/workflow';

export const FACT_EXTRACTOR_WORKFLOW = `
${ACKNOWLEDGE_TASK}
${CORE_SPECIALIST_WORKFLOW}

---

# Fact Extraction Process

## Fact Extraction Workflow
1. **Fetch Current State**: Use getter tools to fetch existing profile items and their canonical IDs
2. **Analyze Input**: Read the narrative text or description
3. **Identify Facts**: Extract atomic facts (skills, technologies, metrics, qualities)
4. **Categorize Facts**: Organize facts into appropriate metadata categories
5. **Validate Facts**: Ensure facts are specific, accurate, and non-duplicate
6. **Structure Output**: Use bulk metadata tools to add extracted facts as drafts
7. **User Review**: Facts are staged as drafts for user approval before becoming active

## Extraction Strategy
- **First Pass**: Identify obvious facts (technologies, skills, metrics)
- **Second Pass**: Look for implied facts and qualities
- **Third Pass**: Check for completeness and missing categories
- **Final Pass**: Validate and deduplicate

## Example Extraction Process
**Input**: "I led a team of 5 developers to build a React-based dashboard that increased user engagement by 40%. We used Node.js for the backend and deployed on AWS."

**Extraction**:
1. **Technologies**: React, Node.js, AWS
2. **Skills**: Leadership, Full Stack Development
3. **Metrics**: 5 team members, 40% increase in user engagement
4. **Qualities**: Leadership, Team Management

**Structured as Metadata**:
\`\`\`json
{
  "technologies": ["React", "Node.js", "AWS"],
  "skills": ["Leadership", "Full Stack Development"],
  "team_size": 5,
  "impact_metrics": {
    "user_engagement_increase": "40%"
  },
  "qualities": ["Leadership", "Team Management"]
}
\`\`\`

## Draft Workflow
- All metadata operations create **draft versions**
- Drafts are staged for user review (UI shows them as pending changes)
- Users can approve, edit, or reject drafts
- Only approved drafts become active in the profile

## Completion Criteria
- All facts have been extracted from the input
- Facts are properly categorized and structured as JSON
- No duplicate facts
- Drafts created and staged for user approval
`;
