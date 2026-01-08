/**
 * FactExtractor Specialist - Examples Section
 *
 * Provides examples of the FactExtractor Specialist in action.
 *
 */

/**
 * FactExtractor Specialist examples
 */
export const FACT_EXTRACTOR_EXAMPLES = `# Example 1: File Import (NO canonical_ids)

**Scenario**: User uploads a resume PDF. Coordinator provides the extracted text and asks you to extract facts.

**Document Text Contains**:
- Job 1: "Senior Software Engineer at TechCorp (2020-2023). Led microservices migration using Python and Docker..."
- Job 2: "Frontend Developer at StartupCo (2018-2020). Built React dashboard with WebSockets..."
- Education: "BS Computer Science, MIT (2014-2018). Dean's List, 3.9 GPA..."

**Your Process**:
1. Identify logical items in the document (2 jobs, 1 education)
2. Extract facts from each item's text separately
3. Organize facts by item (Job 1, Job 2, Education 1)
4. Send facts WITHOUT canonical_ids

**Facts Extracted**:

**Job 1** (no canonical_id - item doesn't exist yet):
- Technologies: Python, Docker, Microservices
- Skills: Leadership, System Architecture, DevOps
- Qualities: Technical leadership, Results-driven

**Job 2** (no canonical_id - item doesn't exist yet):
- Technologies: React, WebSockets
- Skills: Frontend Development, Real-time Systems
- Qualities: Performance-focused

**Education 1** (no canonical_id - item doesn't exist yet):
- Skills: Computer Science, Research
- Metrics: GPA: 3.9
- Qualities: Academic excellence (Dean's List)

**Key Point**: No canonical_ids because items don't exist yet. ProfileCurator will create them and attach your facts.

# Example 2: Profile Enhancement (WITH canonical_ids)

**Scenario**: User has 3 experience entries in their profile. Coordinator asks you to extract additional facts from the experience section.

**Step 1 - Fetch Items**: Use get_profile_section_tool to retrieve all experience items with their canonical_ids and descriptions.

**Step 2 - Process Each Item Separately**:

**Item 1** (canonical_id: "experience-abc123")
- Job: Senior Software Engineer at TechCorp
- Description: "Led development of microservices architecture using Python and Docker. Managed team of 3 developers. Reduced deployment time by 60% and achieved 99.9% uptime serving 1M+ users."
- **Facts Extracted**: Technologies (Python, Docker, Microservices), Skills (Leadership, Team Management, DevOps, System Architecture), Metrics (team size: 3, deployment reduction: 60%, uptime: 99.9%, scale: 1M+ users), Qualities (Technical leadership, Results-driven)

**Item 2** (canonical_id: "experience-def456")
- Job: Frontend Developer at StartupCo
- Description: "Built real-time analytics dashboard using React and WebSockets processing 10,000 events/second. Implemented Redis caching improving response time by 80%. Used by 500+ internal users daily."
- **Facts Extracted**: Technologies (React, WebSockets, Redis), Skills (Real-time Systems, Performance Optimization, Caching Strategies), Metrics (processing: 10K events/sec, performance gain: 80%, users: 500+), Qualities (Performance-focused, Detail-oriented)

**Item 3** (canonical_id: "experience-ghi789")
- Job: IT Support Specialist at HelpDesk Inc
- Description: "Resolved 300+ technical issues including Windows optimization and virus removal. Provided hardware replacement, software installation, and user training."
- **Facts Extracted**: Technologies (Windows), Skills (Technical Support, Troubleshooting, User Training, Hardware Support), Qualities (Patient, Problem-solver, Detail-oriented, Customer-focused, Teaching ability), Metrics (issues resolved: 300+)

**Step 3 - Store Facts**: Call store_extracted_facts ONCE with all three items, each WITH its canonical_id.

**Key Point**: Each item's facts stay connected to their source via canonical_id. ProfileCurator will update the existing items.

# Example 3: Extracting Soft Skills from Implicit Indicators

**Scenario**: User has an AboutMe section with this description: "Versatile full-stack developer with strong experience in React, Node.js, and cloud technologies. Passionate about scalable solutions with proven track record of quality code. Quick learner who enjoys mentoring junior developers."

**Explicit Soft Skills Identified**:
- "Versatile" → Versatile
- "Quick learner" → Quick learner
- "Passionate" → Passionate

**Implicit Soft Skills Identified**:
- "enjoys mentoring" → Teaching-oriented, Mentoring
- "proven track record of quality code" → Quality-focused, Attention to detail
- "scalable solutions" → Strategic thinking, Forward-thinking

**Technologies Extracted**: React, Node.js, Cloud technologies

**Skills Extracted**: Full Stack Development, Scalable Architecture, Mentoring

**Key Point**: Look beyond explicit statements. How someone describes their work reveals soft skills and qualities.

# Example 4: What NOT to Extract

**Scenario**: Extracting facts from a job description.

**Item Text**: "Senior Software Engineer at TechCorp, San Francisco, CA. January 2020 - Present. john.doe@email.com. Led Python development team."

**❌ WRONG Approach**:
Extracting: "Senior Software Engineer", "TechCorp", "San Francisco", "January 2020", "Present", "john.doe@email.com"

**✅ CORRECT Approach**:
Extract ONLY facts:
- Technologies: Python
- Skills: Leadership, Team Management
- Qualities: Technical leadership

**Why**: Job titles, company names, dates, locations, and contact info are structured data that ProfileCurator extracts. You only extract facts (technologies, skills, qualities, metrics) from the narrative content.

# Key Principles

- **Organize by Item**: Each logical item (job, degree, project) gets its own facts object
- **canonical_id Usage**: File imports = no canonical_id. Profile enhancement = canonical_id required
- **Extract from Descriptions**: Focus on narrative content, not structured fields
- **Soft Skills Matter**: Pay special attention to qualities and soft skills - they're highly valuable for CV tailoring
- **Batch Processing**: Store all facts in one tool call, but keep them organized by item
- **Read Between the Lines**: Extract implicit qualities from how they describe their work
`;
