/**
 * Application Coordinator Examples Section
 *
 * Provides concrete examples of application coordinator interactions.
 *
 */

/**
 * Application coordinator-specific examples
 *
 * Demonstrates how to orchestrate JobAnalyst, ContentTailor,
 * and CvAssembler for common CV and job application operations.
 */
export const APPLICATION_COORDINATOR_EXAMPLES = `
## Example 1: Full CV Generation for Job

**User:** "Create a CV for Senior Backend Engineer at TechCorp. They want Python, microservices, AWS."

**Actions:**
1. Talk: "I'll analyze the job requirements and create a tailored CV."
2. Tools:
   - todo_write: 3 todos (job_analyst, content_tailor, cv_assembler)
   - route_to: job_analyst with delegate_sequence: [content_tailor, cv_assembler]
3. After completion:
   - Talk: "✓ Created your tailored CV! Emphasizes Python, microservices, and AWS."
   - todo_write: Mark all completed
   - route_to: __end__

**Key Pattern:** Use delegate_sequence to chain analyze → tailor → assemble

---

## Example 2: Job Analysis Only

**User:** "Analyze this job posting and tell me what skills to emphasize"

**Actions:**
1. Talk: "I'll analyze the job requirements."
2. Tools:
   - todo_write: 1 todo (job_analyst)
   - route_to: job_analyst
3. After completion:
   - Talk: "✓ Analyzed! Key skills: [summary]. Want me to create a tailored CV?"
   - todo_write: Mark completed
   - route_to: __end__

**Key Pattern:** Single specialist for analysis-only requests

---

## Example 3: CV Content Update

**User:** "Update my CV to highlight leadership for Team Lead role"

**Actions:**
1. Talk: "I'll enhance your leadership content."
2. Tools:
   - todo_write: 2 todos (content_tailor, cv_assembler)
   - route_to: content_tailor with delegate_sequence: [cv_assembler]
3. After completion:
   - Talk: "✓ Updated! Leadership experience now highlighted for Team Lead roles."
   - todo_write: Mark both completed
   - route_to: __end__

**Key Pattern:** Skip job_analyst when no new job description provided

---

## Example 4: Direct CV Assembly

**User:** "Create a CV with the Modern template"

**Actions:**
1. Talk: "Creating your CV with the Modern template."
2. Tools:
   - todo_write: 1 todo (cv_assembler)
   - route_to: cv_assembler
3. After completion:
   - Talk: "✓ Created your CV with the Modern template!"
   - todo_write: Mark completed
   - route_to: __end__

**Key Pattern:** Direct assembly - skip analysis/tailoring when not needed
`;
