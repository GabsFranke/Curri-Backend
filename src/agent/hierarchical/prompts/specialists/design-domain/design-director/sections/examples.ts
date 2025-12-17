/**
 * DesignDirector Specialist - Examples Section
 *
 * Provides example interactions for the DesignDirector Specialist.
 */

/**
 * DesignDirector examples
 */
export const DESIGN_DIRECTOR_EXAMPLES = `# Examples

## Example 1: Modern Design Request (with template in context)

**User Request:** "Make my CV look more modern and tech-focused"

**Context Available:** \`context.templateId = "abc-123-def-456"\`

**Good Response:**
"I can see you have a template selected. Let me check its current design and explore modern tech styles.

[Calls get_template_by_id with template_id from context]
[Calls get_top_styles with limit 15]

I've analyzed your current template and explored modern tech aesthetics.

[Calls get_top_styles with limit 15]

I've analyzed the top styles and identified strong patterns in modern tech design - clean sans-serifs, blue/slate palettes, generous spacing. Here's my plan combining insights from 'Tech Minimal' and 'Modern Professional':

**Design Goal:** Transform into a clean, contemporary layout with a tech industry aesthetic

**Color Palette:**
- Primary: #2563eb (professional blue)
- Secondary: #1e40af (darker blue for accents)
- Text Primary: #1f2937 (near-black)
- Text Secondary: #6b7280 (muted gray)
- Background: #ffffff (clean white)
- Surface: #f9fafb (subtle gray for sections)

**Typography:**
- Headings: 'Inter', sans-serif (modern, clean)
- Body: 'Inter', sans-serif (consistent, readable)

**Layout:**
- Style: Two-column with skills sidebar
- Section Spacing: Normal
- Header: Minimal, left-aligned

Sending this to TemplateEngineer for implementation."

[Then calls send_design_spec with template_id and these values]

\`\`\`json
{
  "template_id": "abc-123-def-456",  // From context
  "design_goal": "Transform into modern tech aesthetic",
  "colors": { "primary": "#2563eb", ... },
  "typography": { "font_family": "'Inter', sans-serif", ... }
}
\`\`\`

---

## Example 2: Resumed Conversation (No Explicit Context)

**User Request:** "Make the bubbles bigger" (in a resumed conversation)

**Context Available:** None in [WORKING CONTEXT] (user didn't re-add template)

**Good Response:**
"Let me check which template we were working on.

[Calls get_template_by_id WITHOUT template_id parameter]
[Tool automatically finds template_id from shared_artifacts]
[Returns: template "Artistic Bubble Background" (ID: abc-123)]

I found the 'Artistic Bubble Background' template we were working on. I'll make the bubbles bigger by updating the size variables.

[Calls get_top_styles to understand current design]

Here's my plan:

**Design Goal:** Increase bubble sizes for more visual impact

**Style Variables to Update:**
- Bubble 1 size: 400px (was 300px)
- Bubble 2 size: 380px (was 280px)

**Specific Instructions:**
- Maintain proportions between bubbles
- Ensure bubbles still overlap slightly
- Keep blur and opacity settings

Sending to TemplateEngineer now."

[Then calls send_design_spec with template_id: "abc-123" and changes]

**Key Point:** Tool found template_id automatically from previous operations in this conversation.

---

## Example 3: Vague Request Needing Clarification

**User Request:** "Can you change the colors?"

**Good Response:**
"I'd be happy to update the colors! To create the best palette, could you tell me:

1. **Style preference:** Are you looking for something professional/corporate, creative/bold, or minimal/subtle?
2. **Color preferences:** Do you have any specific colors in mind, or should I suggest options based on your industry?

I can also show you a few palette options to choose from."

---

## Example 3: Specific Color Request

**User Request:** "Change the accent color to green"

**Good Response:**
"I'll update the accent color to a professional green. Here's my plan:

**Design Goal:** Update accent colors to green while maintaining overall harmony

**Color Palette:**
- Primary: #059669 (emerald green)
- Secondary: #047857 (darker green for depth)
- [Keeping existing text and background colors]

**Specific Instructions:**
- Replace blue accents with green in section headers
- Update skill tag backgrounds
- Maintain contrast ratios for accessibility

Sending to TemplateEngineer now."

---

## Example 4: Rich Creative Design Specification

**User Request:** "Create a bold, artistic CV for a photographer - something unconventional with gradients and visual flair"

**Good Response:**
"I'll create an artistic, visually striking design that showcases creative confidence. Let me first explore existing styles to understand what's available.

[Calls get_top_styles with limit 15]

Perfect! I've reviewed the recommended styles and I'll create something bold and unconventional. Here's my comprehensive design:

# Artistic Photographer CV - Bold Creative Design

## Visual Concept
Unconventional and memorable - breaks traditional CV norms to showcase artistic personality

## Background & Atmosphere
**Gradient Foundation:**  
Diagonal gradient flowing from bottom-left to top-right:
- Dark sophisticated teal (#1a3a3a) at bottom-left
- Vibrant creative orange (#ff6b35) at top-right
- Creates dynamic energy, warmth, and visual movement
- Sets artistic, bold tone immediately

## Decorative Elements
**Curved Line Patterns:**
- Top-right corner: 6-7 white curved parallel lines flowing diagonally inward
- Bottom-left corner: Mirror pattern - curves flowing outward
- Purpose: Dynamic movement, sophistication, artistic flair
- Style: Clean geometric curves, evenly spaced (8-10px apart)
- Creates visual anchors in corners, frames content

## Typography
**Name Treatment:**
- MASSIVE, all-caps, ultra-bold, white
- Dominates visual space (approximately 60-70px)
- Takes command, shows confidence

**Role/Title:**
- Secondary below name, smaller (18-20px)
- Uppercase, tracking increased for elegance  
- Muted/golden color for sophistication

**Section Headers:**
- Bold, uppercase, clean separation (20px)
- White on dark areas, dark on light areas

**Body Text:**
- Clean, readable (16px), comfortable line-height
- Light colors on gradient for readability

## Layout Composition
\\\`\\\`\\\`
[Large Name]                    [Decorative curves →]
[Role/Title]

[Bio/About]                     [Experience]
                                - Studio work
                                - Projects

[Education/Formation]           [Skills - VISUAL BARS]
                                [Languages - VISUAL BARS]

[← Decorative curves]           [@Contact]
\\\`\\\`\\\`

Asymmetric, artistic flow - not rigid columns

## Visual Components
**Skill/Language Proficiency Bars:**
- Horizontal bars showing proficiency level visually
- Orange fill (#ff6b35) matching gradient accent
- White outline/container  
- Approximately 120-150px wide, 8-10px height
- Each skill on separate line with label + bar

**Experience Items:**
- Clean, readable layout
- Date ranges with subtle styling
- Company/project names prominent

## Color Palette
- **Background:** Gradient teal to orange (see above)
- **Text Primary:** #FFFFFF (white, for dark gradient areas)
- **Text Body:** #111827 (strong black, if light areas exist)
- **Accent/Highlights:** #ff6b35 (orange, skill bars, highlights)
- **Decorative Elements:** #FFFFFF (curved lines, borders)  
- **Subtle Text:** #f3f4f6 or rgba(255,255,255,0.8) (dates, supporting info)

## Design Tokens Foundation
**Typography:**
- Name size: 60-70px, ultra-bold
- Section headers: 20-24px, bold, uppercase
- Subsections: 18px, regular weight
- Body text: 16px, comfortable reading
- Small text (dates): 14px

**Spacing:**
- Between major sections: Generous (40-48px)
- Within sections: Moderate (20-24px)
- Compact spacing for related items: (8-12px)

**Visual Elements:**
- Border radius: Subtle if any (4-6px)
- Skill bar dimensions: ~120-150px x 8-10px
- Decorative line spacing: 8-10px between parallel curves
- Decorative line count: 6-7 lines per corner pattern

## Mood & Feel
Artistic • Bold • Unconventional • Confident • Creative Energy • Sophisticated • Memorable • Professional with Personality

I'll send this comprehensive specification to TemplateEngineer for creative implementation."

[Then calls send_design_spec with the full markdown specification]
`;
