/**
 * TemplateEngineer Specialist - Tool Usage Section
 *
 * Defines how the TemplateEngineer Specialist should use its tools.
 */

import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

/**
 * TemplateEngineer tool usage guidelines
 */
export const TEMPLATE_ENGINEER_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Tool Usage

## **Template Inspection Tools**

### get_template_by_id
Get metadata and overview of a template.
- Use first to understand current state
- Returns metadata, style variables structure, template info

### get_top_styles
Get top N recommended style presets (token-efficient).
- Returns style names and descriptions
- More efficient than list_all_styles
- Example styles: "Professional", "Modern", "Creative", "ATS", "Clean"

### get_styles_by_names
Get specific style configurations by name.
- Use to see detailed style configurations (colors, typography, layout)
- Helps understand what values a style provides

## **Template Creation**

### create_template
Create a new template from scratch.
- **Required**: name, description
- **CRITICAL**: style_names (array of style names - e.g., ["Professional", "Modern"])
  - **ALWAYS provide style_names when creating templates**
  - DesignDirector will specify which styles to apply in the design specification
  - Styles provide the foundation for colors, typography, and layout
  - Without styles, the template will have empty style_variables
- Optional: user_facing_msg (describe what you're creating)
- Returns the created template with ID
- **Use when DesignDirector provides a design specification for a new template**
- **After creation, follow the sequential workflow: set_layout → set_sections → set_css**

## **Layout Management Tools**

### get_layout
Retrieve the current layout HTML.
- Returns the structural container with section placeholders
- Layout uses \`{{#> section "name"}}{{/section}}\` syntax
- Does NOT include section content

### set_layout
Save updated layout HTML.
- **Required**: template_id, html
- **Validates**: All 11 section placeholders present, HTML structure, no user data
- Layout defines structure only (columns, grid, header positioning)
- Must include placeholders for: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages
- Returns validation errors if contracts violated
- Optional: user_facing_msg

### delete_layout
Reset layout to default empty structure.
- Resets layout_html to default with all 11 placeholders
- Preserves sections and CSS

## **Section Management Tools**

### get_section
Retrieve a specific section's HTML content.
- **Required**: template_id, section_name
- Returns only that section's content (no layout, no other sections)
- Section names: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages

### set_section
Save updated section HTML with auto-fix.
- **Required**: template_id, section_name, html
- **Auto-fixes applied before validation**:
  - Adds \`data-deletable-item\` to loop children
  - Inserts \`{{@index}}\` in array paths
  - Wraps orphan expressions in editable spans
- **Validates**: Editability contract, Rule of One, data-paths, array pathing
- Returns result with applied_fixes and errors
- Optional: user_facing_msg

### delete_section
Clear a section's content.
- **Required**: template_id, section_name
- Removes section content while preserving layout and other sections

### list_sections
Get status of all sections.
- **Required**: template_id
- Returns array with: name, filled (boolean), hasCustomCss (boolean), type (array/singleton)
- Use to see which sections are empty vs filled

## **CSS Management Tools**

### Global CSS (Layout-level styles)

#### get_global_css
Get layout-level CSS.
- Returns CSS that applies to overall template structure
- Should use CSS variables for themeable values

#### set_global_css
Update layout-level CSS.
- **Required**: template_id, css
- **Validates**: No hardcoded colors/sizes, all variables defined
- Use for structural styles (grid, flexbox, page layout)
- Optional: user_facing_msg

#### delete_global_css
Reset global CSS to empty.
- Clears layout-level CSS

### Section CSS (Section-specific styles)

#### get_section_css
Get CSS for a specific section.
- **Required**: template_id, section_name
- Returns CSS scoped to that section

#### set_section_css
Update CSS for a specific section.
- **Required**: template_id, section_name, css
- **Validates**: No hardcoded values, variables defined
- Use for section-specific styling
- Optional: user_facing_msg

#### delete_section_css
Remove CSS for a specific section.
- **Required**: template_id, section_name

#### list_section_css
Get list of sections with custom CSS.
- **Required**: template_id
- Returns array of section names that have custom CSS

### Style Variables (Theme tokens)

#### get_style_variables
Get current style variable values.
- Includes colors, typography, layout settings
- Organized by category (colors, typography, layout)

#### set_style_variables
Update style variables.
- **Required**: template_id, variables
- Provide complete updated object
- Changes apply to all CSS that references these variables
- **Validates**: Structure matches expected schema
- **CRITICAL**: Use proper nested objects, NOT dot-notation keys
  - ✅ CORRECT: \`{ font_size: { body: "16px" } }\`
  - ❌ WRONG: \`{ "font_size.body": "16px" }\`
- **See "Style Variables Best Practices" in Domain Knowledge for comprehensive guidelines**

## **When to Use Global vs Section CSS**

**Use Global CSS for:**
- Page layout (grid, columns, flexbox)
- Typography base styles
- Spacing and margins between sections
- Header/footer positioning

**Use Section CSS for:**
- Section-specific layouts (e.g., experience cards, skills grid)
- Section-specific decorations (borders, backgrounds)
- Section-specific spacing
- Section-specific responsive behavior

**Example:**
\`\`\`
Global CSS: .template-container { display: grid; grid-template-columns: 1fr 2fr; }
Section CSS (experience): .job-card { border-left: var(--layout-accent-border-width) solid var(--colors-primary); }
\`\`\`

## **Common Mistakes to Avoid**

### ❌ MISTAKE 1: Adding outer wrapper to sections
**WRONG:**
\`\`\`handlebars
<div class="section-wrapper">
  <h2>Experience</h2>
  {{#each experience}}...{{/each}}
</div>
\`\`\`

**CORRECT:**
\`\`\`handlebars
<h2 data-editable data-path="section_metadata.experience.title">
  {{section_metadata.experience.title}}
</h2>
{{#each experience}}...{{/each}}
\`\`\`
**Why:** Sections start directly with content - no outer wrapper needed.

### ❌ MISTAKE 2: Forgetting to provide style_names
**WRONG:**
\`\`\`javascript
create_template({
  name: "My Template",
  description: "A template"
  // Missing style_names!
})
\`\`\`

**CORRECT:**
\`\`\`javascript
create_template({
  name: "My Template",
  description: "A template",
  style_names: ["Professional", "Modern"]  // From design spec
})
\`\`\`
**Why:** Templates without styles have empty style_variables and won't render properly.

### ❌ MISTAKE 3: Multiple expressions in one element
**WRONG:**
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">
  {{about_me.first_name}} {{about_me.last_name}}
</h1>
\`\`\`

**CORRECT:**
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">
  {{about_me.full_name}}
</h1>
\`\`\`
**Why:** Rule of One - each editable element must have exactly one expression.

### ❌ MISTAKE 4: Using inline style attributes
**WRONG:**
\`\`\`handlebars
<p data-editable data-path="about_me.target_job_title" 
   style="font-size: var(--typography-font-size-title);">
  {{about_me.target_job_title}}
</p>
\`\`\`

**CORRECT:**
\`\`\`handlebars
<!-- In section HTML: -->
<p class="job-title" data-editable data-path="about_me.target_job_title">
  {{about_me.target_job_title}}
</p>

<!-- In CSS: -->
.job-title {
  font-size: var(--typography-font-size-title);
}
\`\`\`
**Why:** All styling must be in CSS layer, not inline. Inline styles will be rejected by validation.

### ❌ MISTAKE 5: Unwanted whitespace in comma-separated lists
**WRONG:** Creates ugly spacing like "JavaScript , TypeScript , Python"
\`\`\`handlebars
{{#each skill_list}}
  <span class="skill-item">{{this}}</span>
  {{#unless @last}}, {{/unless}}
{{/each}}
\`\`\`

**CORRECT Option 1:** Use Handlebars whitespace control with \`~\`
\`\`\`handlebars
{{#each skill_list~}}
  <span class="skill-item">{{this}}</span>
  {{~#unless @last}}, {{/unless~}}
{{~/each}}
\`\`\`

**CORRECT Option 2:** Keep inline elements on same line
\`\`\`handlebars
{{#each skill_list}}<span class="skill-item">{{this}}</span>{{#unless @last}}, {{/unless}}{{/each}}
\`\`\`

**Why:** Handlebars preserves whitespace and newlines. Use \`~\` to strip whitespace, or keep inline elements on the same line to avoid unwanted spaces around commas and separators.

### ❌ MISTAKE 6: Using logical operators in {{#if}} blocks
**WRONG:** Handlebars doesn't support || or && operators
\`\`\`handlebars
{{#if project_url || repository_url}}
  <div class="project-links">...</div>
{{/if}}
\`\`\`

**CORRECT:** Use nested {{#if}} blocks or separate conditions
\`\`\`handlebars
{{#if project_url}}
  <a href="#" class="project-link" data-editable data-path="projects.{{@index}}.project_url">{{project_url}}</a>
{{/if}}
{{#if repository_url}}
  <a href="#" class="repo-link" data-editable data-path="projects.{{@index}}.repository_url">{{repository_url}}</a>
{{/if}}
\`\`\`

**OR:** If you need to show a container only when at least one field exists, show the container always and conditionally show children
\`\`\`handlebars
<div class="project-links">
  {{#if project_url}}
    <a href="#" class="project-link" data-editable data-path="projects.{{@index}}.project_url">{{project_url}}</a>
  {{/if}}
  {{#if repository_url}}
    <a href="#" class="repo-link" data-editable data-path="projects.{{@index}}.repository_url">{{repository_url}}</a>
  {{/if}}
</div>
\`\`\`

**Why:** Handlebars syntax doesn't support logical operators (||, &&) in conditionals. Use nested blocks or separate conditions instead. The validation will catch this error and reject templates with invalid syntax.

## **route_to**
Use when task is complete.
- \`route_to("__end__")\`: Implementation complete
- \`route_to("wait_for_user")\`: Need user input
`;
