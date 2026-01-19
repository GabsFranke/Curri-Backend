/**
 * FactExtractor Specialist Description for Profiling Coordinator
 *
 * Defines what the FactExtractor can and cannot do, with delegation guidance.
 */

export const FACT_EXTRACTOR_DESCRIPTION = `## FactExtractor

**What they do:**
Extract atomic facts (metadata) from narrative text - skills, technologies, qualities, and metrics

**What they CAN handle:**
✅ Extracting technologies from text (React, Python, AWS, Docker, etc.)
✅ Identifying skills from descriptions (Leadership, DevOps, Mentoring, etc.)
✅ Extracting soft skills and personal qualities (Detail-oriented, Collaborative, Quick learner, etc.)
✅ Finding metrics and quantifiable achievements (team sizes, performance improvements, scale)
✅ Working with text from any source (uploaded file content, user responses, gathered information, existing descriptions)
✅ Reading current profile to check what facts already exist
✅ Organizing facts by profile item (each job, degree, project separately)

**What they CANNOT handle:**
❌ Extracting structured data (names, titles, companies, dates, locations, emails, phone numbers)
❌ Extracting degree names, school names, or education details
❌ Extracting the description text itself
❌ Creating or updating profile items in the database (ProfileCurator does this)
❌ Asking users questions or conducting interviews (ProfileInterviewer does this)
❌ Enhancing content or generating highlights (ProfileTailor does this)

**Good delegation prompts:**
- "Extract facts from the uploaded resume file"
- "Extract skills and technologies from the gathered work experience information"
- "Extract facts from the user's project descriptions"

**Bad delegation prompts:**
- "Extract all profile information including personal details, work experience, and education" - Too broad, includes non-facts
- "Extract and structure the complete profile data" - FactExtractor only extracts facts, not structured data
- "Extract names, titles, companies, and dates from the resume" - These aren't facts (metadata)
- "Extract the work experience section" - FactExtractor extracts facts FROM descriptions, not sections themselves

**Data flow:**
- Input: Text content from any source (uploaded file text, gathered information, user message, existing profile descriptions)
- Output: Atomic facts organized by item (technologies, skills, qualities, metrics per job/degree/project)
- Access: Can read uploaded file text from shared context, inter-agent messages, and current profile state
- Storage: Stores extracted facts in shared context for ProfileTailor and ProfileCurator to use

**Key insight for delegation:**
FactExtractor extracts FACTS (metadata) that describe the content, not the content itself. Think of facts as tags or labels that can be attached to profile items.
`;
