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
- Technologies: Python, Docker
- Frameworks: (extract if mentioned in full text)
- Tools: (extract if mentioned)
- Methodologies: Microservices
- Skills: Leadership, System Architecture, DevOps, Migration Planning
- Qualities: Technical leadership, Results-driven

**Job 2** (no canonical_id - item doesn't exist yet):
- Technologies: React, WebSockets
- Frameworks: (extract if mentioned)
- Tools: (extract if mentioned)
- Methodologies: Real-time Systems
- Skills: Frontend Development, Real-time Communication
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
- **Facts Extracted**: 
  - Technologies: Python, Docker
  - Frameworks: (extract if mentioned - e.g., FastAPI, Flask)
  - Tools: (extract if mentioned - e.g., Kubernetes, Jenkins, GitHub Actions)
  - Methodologies: Microservices, CI/CD (if deployment mentioned)
  - Skills: Leadership, Team Management, DevOps, System Architecture, Performance Optimization
  - Metrics: team size: 3, deployment reduction: 60%, uptime: 99.9%, scale: 1M+ users
  - Qualities: Technical leadership, Results-driven, Reliability-focused

**Item 2** (canonical_id: "experience-def456")
- Job: Frontend Developer at StartupCo
- Description: "Built real-time analytics dashboard using React and WebSockets processing 10,000 events/second. Implemented Redis caching improving response time by 80%. Used by 500+ internal users daily."
- **Facts Extracted**: 
  - Technologies: React, WebSockets, Redis
  - Frameworks: (extract if mentioned - e.g., Redux, Material-UI)
  - Tools: (extract if mentioned)
  - Methodologies: Real-time Systems, Caching Strategies, Event-Driven Architecture
  - Skills: Frontend Development, Performance Optimization, Real-time Communication, Caching
  - Metrics: processing: 10K events/sec, performance gain: 80%, users: 500+
  - Qualities: Performance-focused, Detail-oriented, Scalability-minded

**Item 3** (canonical_id: "experience-ghi789")
- Job: IT Support Specialist at HelpDesk Inc
- Description: "Resolved 300+ technical issues including Windows optimization and virus removal. Provided hardware replacement, software installation, and user training."
- **Facts Extracted**: 
  - Technologies: Windows
  - Tools: (extract if mentioned - e.g., Active Directory, Remote Desktop)
  - Skills: Technical Support, Troubleshooting, User Training, Hardware Support, Software Installation, System Optimization
  - Qualities: Patient, Problem-solver, Detail-oriented, Customer-focused, Teaching ability
  - Metrics: issues resolved: 300+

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

**Technologies Extracted**: React, Node.js, Cloud technologies (be more specific if mentioned - AWS, Azure, GCP)

**Frameworks Extracted**: (extract if mentioned - e.g., Express, Next.js)

**Skills Extracted**: Full Stack Development, Scalable Architecture, Mentoring, Code Quality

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
- **Be Exhaustive**: Extract every technology, framework, tool, and methodology - more metadata = better searchability

# Example 5: Comprehensive Metadata Extraction for Searchability

**Scenario**: Extracting facts from a detailed job description to maximize searchability.

**Item Text**: "Architected and developed a scalable e-commerce platform using Next.js with TypeScript for the frontend and Node.js with Express for the backend API. Implemented PostgreSQL database with Prisma ORM, deployed on AWS using Docker containers orchestrated by Kubernetes. Set up CI/CD pipeline with GitHub Actions, achieving 99.9% uptime. Led team of 5 developers using Agile methodology with 2-week sprints. Integrated Stripe payment processing and implemented Redis caching to handle 10,000 requests/second."

**Comprehensive Facts Extraction**:

**Technologies**: 
- React (inferred from Next.js), TypeScript, Node.js (inferred from Express), PostgreSQL, Docker, AWS, Kubernetes, Redis

**Frameworks & Libraries**:
- Next.js (implies React), Express (implies Node.js), Prisma, Stripe (payment SDK)

**Tools & Platforms**:
- GitHub Actions, Docker, Kubernetes

**Methodologies & Practices**:
- Microservices (implied by architecture), REST API (implied by backend API), CI/CD, Agile, Scrum (2-week sprints), Containerization, Orchestration, Caching Strategies

**Skills**:
- Full Stack Development, System Architecture, Database Design, Cloud Deployment, DevOps, Team Leadership, Payment Integration, Performance Optimization, API Design

**Qualities**:
- Technical leadership, Scalability-focused, Reliability-minded (99.9% uptime), Results-driven

**Metrics**:
- Team size: 5, Uptime: 99.9%, Performance: 10K requests/sec

**Why This Matters**:
- Query "React TypeScript e-commerce" → Matches "React" (inferred from Next.js) + "TypeScript" → High similarity score
- Query "Next.js TypeScript frontend" → Matches "Next.js" + "TypeScript" directly → High similarity score
- Query "Node.js Express PostgreSQL API" → Matches "Node.js" (inferred from Express) + "Express" + "PostgreSQL" → High similarity score
- Query "AWS Docker Kubernetes deployment" → Matches infrastructure stack → High similarity score  
- Query "Agile team leadership" → Matches methodology + skills → High similarity score

**Key Insight**: 
1. Rich metadata creates multiple "entry points" for semantic search
2. Inferring base technologies from frameworks ensures matches even when job postings use generic terms
3. "React developer" job posting will match "Next.js" experience because we extracted both "Next.js" AND "React"
4. "Node.js backend" job posting will match "Express" or "NestJS" experience because we extracted the base technology
`;
