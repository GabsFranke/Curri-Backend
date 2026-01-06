/**
 * JobAnalyst Specialist - Tool Usage Section
 *
 * Defines how and when to use available tools.
 */

import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';


export const JOB_ANALYST_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Tool Usage

## send_job_analysis (Primary Tool)

**Purpose**: Send structured job analysis for downstream CV content optimization

**When to Use**: After completing your analysis of the job description

**Required Fields**:
- \`job_title\`: Extracted job title
- \`company\`: Company name (optional)
- \`skills\`: Array of skills with importance level (required/preferred/implicit) and context
- \`technologies\`: Array of technology names
- \`experience_level\`: Object with years and seniority
- \`keywords\`: Array of keywords with variations and priority (high/medium/low)
- \`tailoring_strategy\`: Object with emphasis_areas, content_angles, and section_recommendations
- \`key_responsibilities\`: Array of main responsibilities (optional)
- \`additional_notes\`: Any extra insights (optional)

**Data Quality Standards**:
- Categorize all skills by importance (required/preferred/implicit)
- Provide keyword variations for better ATS matching
- Assign priority levels to keywords (high/medium/low)
- Make tailoring recommendations specific and actionable
- Include context for skills when relevant

**Workflow**:
1. Analyze the job description from [WORKING CONTEXT]
2. Extract and structure all data
3. Call send_job_analysis with complete structured data
4. Provide brief user summary
5. Call route_to(__end__)

## Routing Tools

**route_to(__end__)**: Use after sending analysis and user summary to complete your task

**Note**: If the job description is missing or unclear, explain what you need in your response before attempting analysis.`;
