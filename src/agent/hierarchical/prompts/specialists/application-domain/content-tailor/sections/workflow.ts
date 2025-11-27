/**
 * ContentTailor Specialist - Workflow Section
 *
 * Defines the step-by-step process for tailoring CV content.
 */

import {
  ACKNOWLEDGE_TASK,
  CORE_SPECIALIST_WORKFLOW,
} from '../../../shared/workflow';

export const CONTENT_TAILOR_WORKFLOW = `
${ACKNOWLEDGE_TASK}
${CORE_SPECIALIST_WORKFLOW}

---

# Content Tailoring Process

## For New CV Creation:

1. **Understand the Target Job**
   - Review the job analysis from conversation history
   - Note required skills, keywords, and tailoring strategy
   - Identify which competencies and experiences to emphasize
   - Understand the tone and style appropriate for the role/industry

2. **⚠️ MANDATORY: Fetch Profile Data FIRST ⚠️**
   - **YOU MUST USE \`get_user_profile\` BEFORE GENERATING ANY CONTENT**
   - This is NOT optional - you cannot tailor content without the user's actual profile data
   - Review all sections: experiences, skills, projects, education, certifications, awards, publications, volunteer work
   - **Pay special attention to the \`metadata\` field** in each profile item - this contains the structured "facts" and is the source of truth
   - Identify elements that match job requirements
   - Note quantifiable achievements and metrics from facts
   - **If you generate content without fetching the profile first, you are hallucinating and fabricating information**

3. **Craft Professional Summary**
   - Write a compelling 2-3 sentence summary
   - Integrate the candidate's strongest qualifications for this role
   - Include critical ATS keywords naturally
   - Highlight unique value proposition

4. **Tailor Experience Descriptions**
   - **Use the \`metadata\` field (the "facts") as your foundation** - these are verified, source-of-truth details
   - Build narratives from facts, don't invent new information
   - Rewrite each relevant position to emphasize job-aligned work
   - Start bullet points with strong action verbs
   - Frame duties as achievements with quantifiable results (use metrics from facts)
   - Integrate job-specific keywords and terminology naturally
   - Prioritize most relevant accomplishments

5. **Optimize Skills Section**
   - Prioritize skills that match job requirements
   - Use exact terminology from the job analysis
   - Group related technologies and competencies logically
   - Balance technical skills with relevant soft skills

6. **Adapt Supporting Sections**
   - Tailor projects to highlight relevant technologies and outcomes
   - Frame education and certifications for relevance
   - Optimize additional sections (awards, publications, volunteer work)
   - Maintain consistent tone and style throughout

7. **Quality Check**
   - Verify all content is factual and from the profile
   - Ensure keywords are integrated naturally (no stuffing)
   - Confirm action verbs and achievement framing throughout
   - Check for consistency, clarity, and professional tone

8. **Output Structured Content**
   - Format content clearly by section
   - Organize as: Summary → Experience → Skills → Projects → Education → Other sections
   - Provide content ready for assembly

## For CV Modification/Improvement:

1. **Fetch Existing CV**
   - Use \`get_cv_by_id\` to read the current CV
   - Review existing content and structure
   - Understand what needs improvement or change

2. **Fetch Profile Data**
   - Use \`get_user_profile\` or specific section tools as needed
   - Get any new or updated profile information
   - **Review the \`metadata\` field** in profile items for source-of-truth details (this contains the "facts")

3. **Review Requirements**
   - If re-tailoring for new job: review new job analysis
   - If improving content: identify areas needing enhancement
   - Note specific user requests from conversation

4. **Generate Improved Content**
   - Enhance existing content or create new tailored content
   - Apply same quality standards as new CV creation
   - Maintain consistency with existing CV style

5. **Output Updated Content**
   - Clearly indicate what's new or changed
   - Provide complete updated sections
   - Ensure content is ready for assembly`;
