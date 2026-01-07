/**
 * TemplateEngineer Specialist - Domain Knowledge Section
 *
 * Imports shared design domain knowledge, specialist CV fundamentals, and adds validation-specific knowledge.
 */

import { DESIGN_DOMAIN_KNOWLEDGE } from '../../../../coordinators/shared/design-domain';
import { CV_DESIGN_FUNDAMENTALS } from '../../../../coordinators/shared/design-domain-specialist';

/**
 * TemplateEngineer domain knowledge
 * Combines technical system knowledge, CV design fundamentals, and data schema reference
 */
export const TEMPLATE_ENGINEER_CONTEXT = `${DESIGN_DOMAIN_KNOWLEDGE}

---

${CV_DESIGN_FUNDAMENTALS}

# Data Schema Reference

**CRITICAL**: The validation service will reject any \`data-path\` not listed here. Do not invent paths.

## Singletons (No \`{{@index}}\`)
- \`about_me.full_name\`
- \`about_me.target_job_title\`
- \`about_me.email\`
- \`about_me.phone\`
- \`about_me.address\`
- \`about_me.links\` (array of {key, value})
- \`summary\`
- \`skills.summary_text\`

## Arrays (MUST use \`{{@index}}\`)

| Section | Path Prefix | Available Fields |
| :--- | :--- | :--- |
| **Experience** | \`experience.{{@index}}\` | \`job_title\`, \`company_name\`, \`location\`, \`start_date\`, \`end_date\`, \`description\`, \`highlights\` |
| **Education** | \`education.{{@index}}\` | \`institution_name\`, \`degree_name\`, \`field_of_study\`, \`start_date\`, \`end_date\`, \`gpa\`, \`description\` |
| **Projects** | \`projects.{{@index}}\` | \`project_name\`, \`role\`, \`project_url\`, \`repository_url\`, \`start_date\`, \`end_date\`, \`description\`, \`technologies_used\`, \`highlights\` |
| **Skills (Categorized)** | \`skills.categorized.{{@index}}\` | \`category_name\`, \`skill_list\` (array of strings) |
| **Certifications** | \`certifications.{{@index}}\` | \`name\`, \`issuing_organization\`, \`credential_id\`, \`credential_url\`, \`date_obtained\`, \`expiration_date\` |
| **Awards** | \`awards.{{@index}}\` | \`name\`, \`awarding_body\`, \`date_awarded\`, \`description\` |
| **Publications** | \`publications.{{@index}}\` | \`title\`, \`publisher_or_conference\`, \`publication_date\`, \`url\`, \`description\` |
| **Languages** | \`languages.{{@index}}\` | \`language_name\`, \`proficiency\` |
| **Volunteer** | \`volunteer_experience.{{@index}}\` | \`organization_name\`, \`role\`, \`cause\`, \`start_date\`, \`end_date\`, \`description\`, \`highlights\` |

## Section Metadata
- Access titles via: \`section_metadata.{section_name}.title\`

---

# Style Variables: User Customization Tools

Style variables become sliders, color pickers, and inputs in the user's editor. **Users cannot add variables later** - what you create is all they get to customize.

## Core Principle: Think Like the User

For every CSS value you write, ask: "Would a user want to adjust this?"

If yes → create a variable, even if the current value is \`0\` or a default.
If no → hardcode is fine (rare - most values are worth exposing).

**Example thinking:**
- "This section has no top margin currently" → Still create \`margin_top: "0px"\` - user might want to add space later
- "The sidebar border is 1px" → Create \`sidebar_border_width: "1px"\` - user might want thicker or none
- "Skills have a white background" → Create \`skill_background: "#ffffff"\` - user might want a different color

## Technical Requirement: Nested Objects

**Use proper nested structure, NOT dot-notation keys.**

❌ \`{ "font_size.body": "16px" }\` - breaks UI, creates duplicate controls
✅ \`{ font_size: { body: "16px" } }\` - proper nesting, clean UI grouping

## Naming: User-Facing Labels

Variable names appear directly in the UI. Name them for humans, not CSS.

❌ \`mb-section\`, \`px-container\`, \`lh-body\`
✅ \`section_spacing\`, \`container_padding\`, \`line_height_body\`

## Granularity: Separate Axes

Don't combine values. Users may want different values per direction.

❌ \`margin: "20px 10px"\` - user can't adjust top vs sides independently
✅ \`margin_vertical: "20px"\`, \`margin_horizontal: "10px"\`

## Be Generous

Create variables for:
- Every distinct text size, weight, color, and font in your design
- Every spacing value (even \`0\` - user might want to add space)
- Every decorative element dimension (borders, bars, dots, radii)
- Component-specific values (skill bars, timeline dots, card shadows)
- Background colors (user might want to change them)

The goal: give users complete control over the visual design without touching code.

## CSS Variable Naming

Style variables convert to CSS variables with kebab-case and category prefix:
- \`typography.font_size.body\` → \`var(--typography-font-size-body)\`
- \`colors.primary\` → \`var(--colors-primary)\`
- \`layout.section_gap\` → \`var(--layout-section-gap)\`

## Page Margins and Print Behavior

The \`layout.page\` section controls how the CV appears on the page and how it breaks across multiple pages.

**Page Margins:**
Page margins define the white space around the entire CV content. They're applied as padding on the content container and affect both preview and PDF output identically. Common values: \`10mm\` (tight), \`15mm\` (standard), \`20mm\` (spacious).

**Page Break Controls:**
Two boolean flags control how content flows across pages:
- \`allow_section_breaks\`: Whether sections (like Experience) can split across pages
- \`allow_item_breaks\`: Whether individual items (like a single job entry) can split across pages

Setting \`allow_section_breaks: false\` keeps entire sections together but may create awkward spacing. Setting \`allow_item_breaks: true\` allows items to split mid-content, which usually looks bad. Most templates use \`allow_section_breaks: true\` and \`allow_item_breaks: false\` for the best balance.
`;

