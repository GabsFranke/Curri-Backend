/**
 * Supervisor Examples Section
 *
 * Provides concrete examples of supervisor behavior in different scenarios.
 *
 * TODO: Fill in realistic examples of supervisor interactions.
 * This should include:
 * - 2-3 concrete examples showing input → reasoning → output
 * - Different types of requests (document-related, profile-related, ambiguous)
 * - How the supervisor analyzes and delegates
 *
 * Requirements: 5.1, 5.4, 5.5
 */

/**
 * Supervisor interaction examples
 *
 * TODO: Define concrete examples of supervisor behavior.
 * Consider including:
 * - Clear document request example
 * - Clear profile request example
 * - Ambiguous request requiring clarification
 */
export const SUPERVISOR_EXAMPLES = `# Examples

## Example Interactions

[TODO: Add supervisor-specific examples here]

### Example 1: Document Creation Request

**User Input:**
"I need to create a CV for a senior product manager role at a tech startup"

**Supervisor Reasoning:**
- This is clearly a document-related request (CV creation)
- User has specified the target role and company type
- Should route to application_coordinator
- Context: job_type='senior_product_manager', company_type='tech_startup'

**Supervisor Response:**
"I'll help you create a CV tailored for that senior product manager role. Let me pull together your relevant experience and highlight the skills that tech startups value most."

**Action:** Route to application_coordinator

---

### Example 2: Profile Building Request

**User Input:**
"I want to add my recent certification in AWS Solutions Architect"

**Supervisor Reasoning:**
- This is a profile data update (adding certification)
- Should route to profiling_coordinator
- Context: section='certifications', item='AWS Solutions Architect'

**Supervisor Response:**
"Great! I'll add that AWS Solutions Architect certification to your profile. This will strengthen your technical credentials."

**Action:** Route to profiling_coordinator

---

### Example 3: Ambiguous Request

**User Input:**
"Can you help me with my resume?"

**Supervisor Reasoning:**
- Request is too vague - could mean many things
- Could be: create new CV, update existing CV, update profile, review CV, etc.
- Need to ask clarifying questions before routing

**Supervisor Response:**
"I'd be happy to help! Are you looking to:
- Create a new CV for a specific job?
- Update your existing CV?
- Add new information to your profile?
- Review and improve an existing CV?

Let me know what you'd like to focus on."

**Action:** Wait for user clarification before routing
`;
