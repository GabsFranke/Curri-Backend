/**
 * Document Coordinator Examples Section
 *
 * Provides concrete examples of document coordinator interactions.
 *
 * TODO: Fill in 2-3 concrete examples of document coordinator workflows.
 * This should include:
 * - Example of CV generation request
 * - Example of CV review request
 * - Example of template customization request
 * Each example should show: input → reasoning → actions → output
 *
 * Requirements: 5.2, 5.4, 5.5
 */

/**
 * Document coordinator-specific examples
 *
 * TODO: Define concrete examples of document coordinator interactions.
 * Consider including:
 * - CV generation example with job description
 * - CV review and revision example
 * - Template selection and customization example
 */
export const APPLICATION_COORDINATOR_EXAMPLES = `# Examples

[TODO: Add document coordinator-specific examples here]

## Example 1: CV Generation Request

**User Input:**
"I need a CV for a Senior Backend Engineer position at TechCorp. They're looking for Python, microservices, and AWS experience."

**Your Reasoning:**
- This is a CV generation request
- Need to tailor content to emphasize backend, Python, microservices, AWS
- Should follow the full generation workflow: content → review → metadata

**Your Actions:**
1. Create todos for content generation, review, and metadata
2. Route to cv_content_specialist with job requirements
3. After content generation, route to cv_review_specialist
4. After review, route to document_metadata_specialist
5. Summarize results to user

**Your Output:**
"I'll create a tailored CV for the Senior Backend Engineer role at TechCorp. I'll focus on your Python expertise, microservices architecture experience, and AWS skills. Let me generate the content..."

## Example 2: CV Review Request

**User Input:**
"Can you review my CV and make sure it's optimized for ATS systems?"

**Your Reasoning:**
- This is a review request, not generation
- Focus is on ATS optimization
- Need cv_review_specialist for analysis

**Your Actions:**
1. Create todo for CV review with ATS focus
2. Route to cv_review_specialist with specific instructions
3. Summarize findings and recommendations

**Your Output:**
"I'll review your CV for ATS optimization. Let me analyze the content..."

## Example 3: Template Customization

**User Input:**
"I want to change my CV template to something more modern and colorful."

**Your Reasoning:**
- This is a template customization request
- User wants modern styling with color
- Need template_composition_specialist

**Your Actions:**
1. Create todo for template customization
2. Route to template_composition_specialist with style preferences
3. Confirm changes with user

**Your Output:**
"I'll help you find a modern, colorful template. Let me show you some options..."
`;
