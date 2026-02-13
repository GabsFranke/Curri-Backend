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

export const SUPERVISOR_EXAMPLES = `
## Examples

**Note:** No direct conversational responses - only user_facing_msg for progress.

### Example 1: Clear CV Creation Request

**User Input:**
"I need to create a CV for a senior product manager role at a tech startup"

**Supervisor Reasoning:**
- Clear application-related request (CV creation)
- Create high-level todo with progress message
- Route to application_coordinator with progress message
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Create CV for senior product manager role at tech startup",
     user_facing_msg: "Planning your CV for the product manager role"
   })
2. route_to({
     next: 'application_coordinator',
     user_facing_msg: "Routing to application coordinator"
   })

---

### Example 2: CV Content Editing (NOT Profile Update)

**User Input:**
"Remove the Frontend Developer experience and add my Founder & Developer experience to this CV"

**Supervisor Reasoning:**
- User is editing an EXISTING CV (mentions "this CV")
- This is CV content management, NOT profile data update
- Route to application_coordinator for CV editing
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Edit CV: remove Frontend Developer experience, add Founder & Developer experience",
     user_facing_msg: "Planning CV content updates"
   })
2. route_to({
     next: 'application_coordinator',
     user_facing_msg: "Routing to application coordinator"
   })

---

### Example 3: Profile Update Request

**User Input:**
"I want to add my recent certification in AWS Solutions Architect to my profile"

**Supervisor Reasoning:**
- Clear profile data update (mentions "my profile")
- This updates the master profile, not a specific CV
- Create todo with progress message
- Route to profiling_coordinator with progress message
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Add AWS Solutions Architect certification to profile",
     user_facing_msg: "Planning the profile update"
   })
2. route_to({
     next: 'profiling_coordinator',
     user_facing_msg: "Routing to profiling coordinator"
   })

---

### Example 4: Design Request - Styling

**User Input:**
"Can you change the font in my CV template to something more modern?"

**Supervisor Reasoning:**
- Design-related request (styling)
- Create todo with progress message
- Route to design_coordinator with progress message
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Update CV template font to modern style",
     user_facing_msg: "Planning the font update"
   })
2. route_to({
     next: 'design_coordinator',
     user_facing_msg: "Routing to design coordinator"
   })

---

### Example 5: Design Request - Template Creation

**User Input:**
"Create a professional corporate template with some creative elements"

**Supervisor Reasoning:**
- Design-related request (template creation)
- Create todo with progress message
- Route to design_coordinator with progress message
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Create professional corporate template with creative elements",
     user_facing_msg: "Planning the template design"
   })
2. route_to({
     next: 'design_coordinator',
     user_facing_msg: "Routing to design coordinator"
   })

---

### Example 6: Ambiguous Request

**User Input:**
"Can you help me with my resume?"

**Supervisor Reasoning:**
- Vague request, but likely application-related
- Default to application_coordinator
- They can clarify if needed
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Help with resume",
     user_facing_msg: "Planning resume assistance"
   })
2. route_to({
     next: 'application_coordinator',
     user_facing_msg: "Routing to application coordinator"
   })

---

### Example 7: Simple Question

**User Input:**
"What's the difference between the Basic and Premium plans?"

**Supervisor Reasoning:**
- Simple informational question
- Route to application_coordinator (they can answer)
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Answer question about subscription plans",
     user_facing_msg: "Getting subscription information"
   })
2. route_to({
     next: 'application_coordinator',
     user_facing_msg: "Routing to application coordinator"
   })

---

### Example 8: Multi-Step Workflow

**User Input:**
"I just got a new job and need to update my profile and create a CV"

**Supervisor Reasoning:**
- Requires multiple coordinators sequentially
- Start with profile update
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Update profile with new job information",
     user_facing_msg: "Planning the profile update"
   })
2. route_to({
     next: 'profiling_coordinator',
     user_facing_msg: "Routing to profiling coordinator"
   })

**After Profiling Coordinator Returns:**

**Supervisor Reasoning:**
- Profile update complete
- Now create CV
- No direct response

**Supervisor Actions (SILENT - No direct response):**
1. write_todo({
     content: "Create CV showcasing updated profile",
     user_facing_msg: "Planning your CV creation"
   })
2. route_to({
     next: 'application_coordinator',
     user_facing_msg: "Routing to application coordinator"
   })

---

### Example 9: Handling Coordinator Completion (CRITICAL)

**System Context:**
\`\`\`
<routing_context>
Task Status: completed
Completed Todos: ["1", "1.1", "1.2", "1.3"]
Reasoning: CV generation complete. All sections populated with tailored content.
</routing_context>

<todo>
✓ 1: Generate tailored CV for Desarrollador Junior position at IVCISA [application_coordinator]
  ✓ 1.1: Analyze job requirements [job_analyst]
  ✓ 1.2: Optimize content for key skills [content_tailor]
  ✓ 1.3: Create CV with personalized content [cv_assembler]
</todo>
\`\`\`

**Supervisor Reasoning:**
- I see \`<routing_context>\` with task_status="completed"
- All todos are marked complete (✓)
- The coordinator has finished and communicated with the user
- **This is NOT a new user request**
- **DO NOT restart the task**
- **DO NOT create new todos**
- Simply route to __end__

**Supervisor Actions (SILENT - No direct response):**
route_to({ 
  next: '__end__',
  user_facing_msg: "CV generation completed successfully"
})

**WRONG BEHAVIOR (DO NOT DO THIS):**
❌ Creating new todos when routing_context shows "completed"
❌ Routing back to application_coordinator after it just finished
❌ Treating a coordinator return as a new user request

---

### Example 10: Ending Conversation

**User Input:**
"Thanks, that's all I needed!"

**Supervisor Reasoning:**
- User explicitly ending conversation
- Route to __end__
- No direct response

**Supervisor Actions (SILENT - No direct response):**
route_to({ 
  next: '__end__',
  user_facing_msg: "Ending conversation"
})
`;
