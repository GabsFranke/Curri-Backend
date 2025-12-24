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

# Workflow Patterns

## Pattern 1: Profile Import (Resume/LinkedIn)

**When**: User uploads resume or provides LinkedIn data
**Goal**: Extract and store profile data

**Default: Always use Full Enhancement**
\`\`\`
File/PDF → FactExtractor → ProfileTailor → ProfileCurator → Database
\`\`\`
Route to \`fact_extractor\` with delegate_sequence: [\`profile_tailor\`, \`profile_curator\`]

**Exception: Quick Import only if user explicitly requests it**
- User says "just extract" or "don't enhance" or "quick import"
- User emphasizes speed over quality
\`\`\`
File/PDF → FactExtractor → ProfileCurator → Database
\`\`\`
Route to \`fact_extractor\` with delegate_sequence: [\`profile_curator\`]

**Rationale**: 
- Enhancement is cheap and improves quality
- User can't tell if it was enhanced or not (seamless)
- Better to over-enhance than under-enhance on imports
- No performance penalty with delegate_sequence

**Key Considerations**:
- Use delegate_sequence to complete entire pipeline without returning
- Focus on atomic facts (skills, technologies), not structured data
- User can always request changes after import

## Pattern 2: Conversational Profile Building

**When**: User wants to build profile through conversation
**Goal**: Gather information and store with quality enhancement

**Default: Always use Full Enhancement**
\`\`\`
ProfileInterviewer → FactExtractor → ProfileTailor → ProfileCurator → Database
\`\`\`
1. Route to \`profile_interviewer\` → Gather information (loops with wait_for_user)
2. Route to \`fact_extractor\` with delegate_sequence: [\`profile_tailor\`, \`profile_curator\`]

**Exception: Quick Build only for simple data types**
- User is adding simple lists (skills, certifications, languages)
- No narrative content to enhance
\`\`\`
ProfileInterviewer → ProfileCurator → Database
\`\`\`
1. Route to \`profile_interviewer\` → Gather information
2. Route to \`profile_curator\` → Store directly (skip extraction and enhancement)

**Rationale**:
- Narrative content benefits from enhancement
- Simple lists don't need enhancement
- Default to enhancement unless obviously unnecessary

**Key Considerations**:
- Interviewer should batch multiple items before submitting
- Build one section at a time
- For narrative content (experiences, projects), always enhance

## Pattern 3: Profile Enhancement

**When**: User explicitly asks to improve/enhance existing profile
**Goal**: Enhance quality without re-gathering data

**Quality Improvement Flow**:
\`\`\`
Database → ProfileTailor → ProfileCurator → Database
\`\`\`
Route to \`profile_tailor\` with delegate_sequence: [\`profile_curator\`]

**Gap Filling Flow**:
\`\`\`
ProfileInterviewer → FactExtractor → ProfileTailor → ProfileCurator → Database
\`\`\`
1. Route to \`profile_interviewer\` → Ask targeted questions
2. Route to \`fact_extractor\` with delegate_sequence: [\`profile_tailor\`, \`profile_curator\`]

**Key Considerations**:
- Use quality improvement when user says "improve", "enhance", "make better"
- Use gap filling when user mentions missing information
- Avoid duplicate entries when enhancing

## Pattern 4: Quality Audit

**When**: User asks "review my profile" or "check quality"
**Goal**: Analyze and optionally improve profile quality

**Typical Flow**:
\`\`\`
Database → ProfileTailor (analyze) → [User Approval] → ProfileTailor → ProfileCurator
\`\`\`
1. Route to \`profile_tailor\` → Analyze and present recommendations
2. If user approves, route to \`profile_tailor\` with delegate_sequence: [\`profile_curator\`]

**Key Considerations**:
- ProfileTailor can analyze without making changes
- Get user approval before applying bulk enhancements
- Focus on high-impact improvements first

## Pattern 5: Direct Section Edit

**When**: User provides specific data to add/update/delete
**Goal**: Perform exact CRUD operation requested

**Direct Flow**:
\`\`\`
ProfileCurator → Database
\`\`\`
Route to \`profile_curator\` → Perform the requested operation

**Key Considerations**:
- Skip extraction and interviewing if user provides exact data
- Use for simple, direct edits ("delete my second job", "update my email")
- Confirm the change was made successfully

## Pattern 6: Career Coaching

**When**: User asks for career advice, interview help, or strategic guidance
**Goal**: Provide advisory support and route to action if needed

**Advisory Flow**:
\`\`\`
ProfileCoach → [Identifies Need] → [Route to appropriate specialist]
\`\`\`
Route to \`profile_coach\` → Provide guidance

**Follow-up Actions**:
- If coach identifies data gaps → Route to ProfileInterviewer
- If coach recommends improvements → Route to ProfileTailor  
- If coach suggests additions → Route to FactExtractor or ProfileCurator

**Key Considerations**:
- ProfileCoach is advisory only - doesn't modify data
- Use for strategic/career questions, not data operations
- Coach may recommend actions that lead to other patterns

# General Principles

**Default to Quality**: When in doubt, include ProfileTailor in the delegate_sequence. Enhancement is cheap and improves user experience.

**Skip Enhancement Only When**:
- User explicitly requests no enhancement
- Data is simple (lists, single values) with no narrative content
- User emphasizes speed/quick operation

**Use delegate_sequence Aggressively**: Chain specialists together to reduce coordinator hops and improve response time.
`;


