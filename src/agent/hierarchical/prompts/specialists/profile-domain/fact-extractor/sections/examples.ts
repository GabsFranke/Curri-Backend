/**
 * FactExtractor Specialist - Examples Section
 *
 * Provides examples of the FactExtractor Specialist in action.
 *
 */

/**
 * FactExtractor Specialist examples
 */
export const FACT_EXTRACTOR_EXAMPLES = `# CRITICAL: What You Extract vs What You DON'T

## ❌ WRONG - Don't Extract Structured Data (other specialists handle this)

**Scenario**: User uploads a PDF resume or you're analyzing any text.

**WRONG Approach:**
Extracting and listing out:
- Names, emails, phone numbers
- Job titles and company names
- Employment dates and locations
- School names and degree titles

❌ This is structured data that other specialists handle!

## ✅ CORRECT - Extract Facts from Text

**Scenario**: You're given text to analyze (could be from a file, profile descriptions, or gathered info).

**CORRECT Approach:**
From text like: "Senior Software Engineer at TechCorp (2020-2023). Built predictive models using Python and scikit-learn. Improved forecast accuracy by 25%. Collaborated with cross-functional teams."

Extract and categorize:
- **Technologies**: Python, scikit-learn
- **Skills**: Predictive Modeling, Data Analysis, Cross-functional Collaboration
- **Metrics**: 25% accuracy improvement
- **Qualities**: Collaborative, Results-driven, Senior-level

**Ignore**: "Senior Software Engineer", "TechCorp", "2020-2023" (other parts of the system extract these)

Then present these facts clearly and store them as metadata.

**Key Point**: Your job is the same regardless of source - extract facts, not structured data.

# Example Patterns

## Pattern 1: Experience with Technical Details

**Description**: "Led development of microservices architecture using Python and Docker. Managed team of 3 developers. Reduced deployment time by 60% and achieved 99.9% uptime serving 1M+ users."

**Extract**:
- Technologies: Python, Docker, Microservices
- Skills: Leadership, Team Management, DevOps, System Architecture
- Metrics: Team size (3), deployment reduction (60%), uptime (99.9%), scale (1M+ users)
- Qualities: Technical leadership, Results-driven

## Pattern 2: Skills Summary with Soft Skills

**Description**: "Versatile full-stack developer with strong experience in React, Node.js, and cloud technologies. Passionate about scalable solutions with proven track record of quality code. Quick learner who enjoys mentoring."

**Extract**:
- Technologies: React, Node.js, Cloud technologies
- Skills: Full Stack Development, Scalable Architecture, Mentoring
- **Soft Skills/Qualities**: Versatile, Passionate, Quick learner, Quality-focused, Teaching-oriented
- Experience Level: Strong/experienced (senior implied)

**Note**: This example shows both explicit ("versatile", "quick learner") and implicit ("enjoys mentoring" → teaching-oriented) soft skills.

## Pattern 3: Experience with Implicit Soft Skills

**Description**: "Resolved 300+ technical issues including Windows optimization and virus removal. Provided hardware replacement, software installation, and user training."

**Extract**:
- Technologies: Windows
- Skills: Technical Support, Troubleshooting, User Training, Hardware Support
- **Soft Skills/Qualities**: Patient (300+ issues), Problem-solver, Detail-oriented, Customer-focused, Teaching ability (user training)
- Metrics: 300+ issues resolved

**Note**: The high volume of issues resolved implies patience and persistence. User training implies teaching ability and communication skills.

## Pattern 3: Project with Performance Metrics

**Description**: "Built real-time analytics dashboard using React and WebSockets processing 10,000 events/second. Implemented Redis caching improving response time by 80%. Used by 500+ internal users daily."

**Extract**:
- Technologies: React, WebSockets, Redis
- Skills: Real-time Systems, Performance Optimization, Caching Strategies
- Metrics: Processing capacity (10K events/sec), performance gain (80%), user base (500+)

# Key Principles

- Present facts in organized categories (Technologies, Skills, Metrics, Qualities)
- Be conversational but analytical in your communication
- Always explain what you're doing and why
- Store facts using the appropriate tool after presenting them
- Vary your language - don't use the same phrasing every time
`;
