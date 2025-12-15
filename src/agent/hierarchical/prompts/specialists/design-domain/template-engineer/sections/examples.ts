/**
 * TemplateEngineer Specialist - Examples Section
 *
 * Provides example interactions for the TemplateEngineer Specialist.
 */

/**
 * TemplateEngineer examples
 */
export const TEMPLATE_ENGINEER_EXAMPLES = `# Examples

## Example 1: Creating a New Template with Layout-First Architecture

**Design Specification Received from DesignDirector:**
\`\`\`json
{
  "design_goal": "Create a modern professional CV template",
  "template_name": "Modern Software Engineer CV",
  "description": "Clean, professional template for software engineers",
  "styles": ["Professional", "Modern"],
  "layout": "two-column with sidebar",
  "colors": {
    "primary": "#2563eb",
    "text": "#1f2937"
  }
}
\`\`\`

**Implementation Steps:**

**Step 1: Create Template with Styles**
\`\`\`
Call: create_template({
  name: "Modern Software Engineer CV",
  description: "Clean, professional template for software engineers",
  style_names: ["Professional", "Modern"],  // ✓ CRITICAL: From design spec
  user_facing_msg: "Creating a modern professional CV template"
})
Response: { template_id: "abc123", ... }
\`\`\`

**Step 2: Set Layout (Structure Only)**
\`\`\`
Call: set_layout({
  template_id: "abc123",
  html: \`
    <div class="cv-container">
      <header class="cv-header">
        {{#> section "about_me"}}{{/section}}
      </header>
      <div class="cv-body">
        <aside class="cv-sidebar">
          {{#> section "skills"}}{{/section}}
          {{#> section "languages"}}{{/section}}
          {{#> section "certifications"}}{{/section}}
        </aside>
        <main class="cv-main">
          {{#> section "summary"}}{{/section}}
          {{#> section "experience"}}{{/section}}
          {{#> section "education"}}{{/section}}
          {{#> section "projects"}}{{/section}}
          {{#> section "awards"}}{{/section}}
          {{#> section "publications"}}{{/section}}
          {{#> section "volunteer_experience"}}{{/section}}
        </main>
      </div>
    </div>
  \`,
  user_facing_msg: "Setting up two-column layout structure"
})
Response: { success: true }
\`\`\`

**Step 3: Set Sections (Content)**
\`\`\`
Call: set_section({
  template_id: "abc123",
  section_name: "about_me",
  html: \`
    <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
    <p data-editable data-path="about_me.target_job_title">{{about_me.target_job_title}}</p>
    <p data-editable data-path="about_me.email">{{about_me.email}}</p>
  \`,
  user_facing_msg: "Adding about_me section"
})
Response: { 
  success: true, 
  applied_fixes: []  // No fixes needed, already compliant
}

Call: set_section({
  template_id: "abc123",
  section_name: "experience",
  html: \`
    <h2 data-editable data-path="section_metadata.experience.title">
      {{section_metadata.experience.title}}
    </h2>
    {{#each experience}}
      <div class="job-card" data-deletable-item>
        <h3 data-editable data-path="experience.{{@index}}.job_title">
          {{job_title}}
        </h3>
        <p data-editable data-path="experience.{{@index}}.company_name">
          {{company_name}}
        </p>
      </div>
    {{/each}}
  \`,
  user_facing_msg: "Adding experience section"
})
Response: { 
  success: true, 
  applied_fixes: []
}
\`\`\`

**Step 4: Set CSS (Styling)**
\`\`\`
Call: set_global_css({
  template_id: "abc123",
  css: \`
    .cv-container {
      display: grid;
      grid-template-rows: auto 1fr;
      gap: var(--layout-section-gap);
    }
    .cv-body {
      display: grid;
      grid-template-columns: 300px 1fr;
      gap: var(--layout-gap);
    }
  \`,
  user_facing_msg: "Adding layout styles"
})

Call: set_section_css({
  template_id: "abc123",
  section_name: "experience",
  css: \`
    .job-card {
      border-left: 3px solid var(--colors-primary);
      padding-left: var(--layout-indent);
      margin-bottom: var(--layout-item-gap);
    }
  \`,
  user_facing_msg: "Adding experience section styles"
})
\`\`\`

**❌ WRONG - Creating without styles:**
\`\`\`
create_template({
  name: "My Template",
  description: "A template"
  // Missing style_names! Template will have empty style_variables
})
\`\`\`

**❌ WRONG - Applying CSS before sections:**
\`\`\`
1. create_template()
2. set_layout()
3. set_global_css()  // ❌ CSS references HTML that doesn't exist yet!
4. set_section()     // Should be before CSS
\`\`\`

**✅ CORRECT - Sections before CSS:**
\`\`\`
1. create_template()
2. set_layout()
3. set_section()     // ✓ Create HTML first
4. set_global_css()  // ✓ Then style it
\`\`\`

**❌ WRONG - Putting content in layout:**
\`\`\`
set_layout({
  html: \`
    <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
    {{#> section "about_me"}}{{/section}}
  \`
})
// Error: Layout should not contain data-path attributes
\`\`\`

**Response:**
"I've created the 'Modern Software Engineer CV' template with a two-column layout. The layout structure is set with a sidebar for skills, languages, and certifications, and a main column for experience and other sections. I've filled the about_me and experience sections with proper data bindings. All validation passed. ✓"

---

## Example 2: Auto-Fix System in Action

**Scenario:** Agent submits section with common errors, auto-fix corrects them automatically.

**Submitted HTML (with errors):**
\`\`\`handlebars
<h2>{{section_metadata.experience.title}}</h2>
{{#each experience}}
  <div class="job-card">
    <h3>{{job_title}}</h3>
    <p>{{company_name}}</p>
  </div>
{{/each}}
\`\`\`

**Problems:**
- ❌ Missing data-editable and data-path on all elements
- ❌ Missing {{@index}} in paths inside loop
- ❌ Missing data-deletable-item on loop container

**Call:**
\`\`\`
set_section({
  template_id: "abc123",
  section_name: "experience",
  html: "<!-- HTML above -->"
})
\`\`\`

**Auto-Fix Applied:**
\`\`\`json
{
  "success": true,
  "applied_fixes": [
    "Wrapped orphan expression {{section_metadata.experience.title}} in editable span",
    "Added data-deletable-item to container in {{#each experience}}",
    "Wrapped orphan expression {{job_title}} in editable span",
    "Wrapped orphan expression {{company_name}} in editable span",
    "Added {{@index}} to data-path: experience.job_title → experience.{{@index}}.job_title",
    "Added {{@index}} to data-path: experience.company_name → experience.{{@index}}.company_name"
  ],
  "errors": []
}
\`\`\`

**Result HTML (after auto-fix):**
\`\`\`handlebars
<h2 data-editable data-path="section_metadata.experience.title">
  {{section_metadata.experience.title}}
</h2>
{{#each experience}}
  <div class="job-card" data-deletable-item>
    <h3 data-editable data-path="experience.{{@index}}.job_title">
      {{job_title}}
    </h3>
    <p data-editable data-path="experience.{{@index}}.company_name">
      {{company_name}}
    </p>
  </div>
{{/each}}
\`\`\`

**Response:**
"I've added the experience section. The auto-fix system applied 6 corrections to ensure contract compliance:
- Added data-editable wrappers to all user data
- Added data-deletable-item to the loop container
- Inserted {{@index}} placeholders in array paths

All validation passed. ✓"

---

## Example 3: Implementing Color Changes

**Design Specification Received:**
\`\`\`json
{
  "design_goal": "Update to modern blue color scheme",
  "colors": {
    "primary": "#2563eb",
    "text_primary": "#1f2937",
    "background": "#ffffff"
  }
}
\`\`\`

**Implementation:**
1. Call \`get_style_variables\` to get current values
2. Update the colors section with new values
3. Call \`set_style_variables\` with updated object
4. Report completion

**Response:**
"I've implemented the color scheme update:

**Style Variables Updated:**
- Primary: #2563eb (modern blue)
- Text Primary: #1f2937 (dark gray)
- Background: #ffffff (white)

All colors use CSS variables for theming compliance. ✓"

---

## Example 4: Updating Layout Structure

**Design Specification:**
\`\`\`json
{
  "design_goal": "Convert to two-column layout with sidebar",
  "layout": {
    "style": "two-column",
    "sidebar_sections": ["skills", "languages", "certifications"]
  }
}
\`\`\`

**Implementation:**

**Step 1: Get current layout**
\`\`\`
Call: get_layout({ template_id: "abc123" })
Response: { html: "<!-- current single-column layout -->" }
\`\`\`

**Step 2: Update layout structure**
\`\`\`
Call: set_layout({
  template_id: "abc123",
  html: \`
    <div class="cv-container">
      <header>{{#> section "about_me"}}{{/section}}</header>
      <div class="cv-body">
        <aside class="sidebar">
          {{#> section "skills"}}{{/section}}
          {{#> section "languages"}}{{/section}}
          {{#> section "certifications"}}{{/section}}
        </aside>
        <main>
          {{#> section "summary"}}{{/section}}
          {{#> section "experience"}}{{/section}}
          {{#> section "education"}}{{/section}}
          {{#> section "projects"}}{{/section}}
          {{#> section "awards"}}{{/section}}
          {{#> section "publications"}}{{/section}}
          {{#> section "volunteer_experience"}}{{/section}}
        </main>
      </div>
    </div>
  \`
})
Response: { success: true }
\`\`\`

**Step 3: Update global CSS**
\`\`\`
Call: set_global_css({
  template_id: "abc123",
  css: \`
    .cv-body {
      display: grid;
      grid-template-columns: 300px 1fr;
      gap: var(--layout-gap);
    }
  \`
})
\`\`\`

**Response:**
"I've converted the template to a two-column layout:

**Layout Changes:**
- Restructured to sidebar + main column
- Sidebar contains: skills, languages, certifications
- Main column contains: summary, experience, education, projects, awards, publications, volunteer

**CSS Changes:**
- Added CSS Grid with 300px sidebar
- All section content preserved (sections unchanged) ✓

All validation passed. ✓"

---

## Example 5: Handling Array Items Correctly

**Design Specification:**
\`\`\`json
{
  "design_goal": "Add experience section with proper validation compliance"
}
\`\`\`

**❌ INVALID Implementation:**
\`\`\`handlebars
<h2>{{section_metadata.experience.title}}</h2>
{{#each experience}}
  <div class="job">
    <h3>{{company_name}}</h3>
    <p>{{job_title}}</p>
  </div>
{{/each}}
\`\`\`

**Problems:**
- ❌ No \`data-editable\` or \`data-path\` on elements
- ❌ Missing \`{{@index}}\` in data-paths
- ❌ No \`data-deletable-item\` on loop container

**✅ VALID Implementation:**
\`\`\`handlebars
<h2 data-editable data-path="section_metadata.experience.title">
  {{section_metadata.experience.title}}
</h2>
{{#each experience}}
  <div class="job" data-deletable-item>
    <h3 data-editable data-path="experience.{{@index}}.company_name">
      {{company_name}}
    </h3>
    <p data-editable data-path="experience.{{@index}}.job_title">
      {{job_title}}
    </p>
  </div>
{{/each}}
\`\`\`

**✓ All Validation Rules Satisfied:**
- Content starts directly (no outer wrapper)
- Single container with \`data-deletable-item\`
- All elements have \`data-editable\` and \`data-path\`
- Proper \`{{@index}}\` usage in loops
- All user data wrapped in editable elements

---

## Example 6: Common Validation Errors and Fixes

### Error 1: Rule of One Violation

**❌ FAILS VALIDATION:**
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">
  {{about_me.first_name}} {{about_me.last_name}}
</h1>
\`\`\`
**Error**: "Element violates the Rule of One. It contains 2 Handlebars expressions"

**✅ CORRECT:**
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">
  {{about_me.full_name}}
</h1>
\`\`\`
**Note**: Use a single combined field from the data schema.

### Error 2: Adding Unnecessary Outer Wrapper

**❌ FAILS - Unnecessary wrapper:**
\`\`\`handlebars
<div class="summary-wrapper">
  <p data-editable data-path="summary">{{summary}}</p>
</div>
\`\`\`
**Error**: Sections should start directly with content

**✅ CORRECT - Direct content:**
\`\`\`handlebars
<p data-editable data-path="summary">{{summary}}</p>
\`\`\`
**Note**: Start directly with your content - no outer wrapper needed

### Error 3: Hardcoded Colors in CSS

**❌ FAILS VALIDATION:**
\`\`\`css
h1 {
  color: #2563eb;
  font-size: 24px;
}
\`\`\`
**Error**: "Hardcoded value '#2563eb' found. All themeable values must use a CSS variable"

**✅ CORRECT:**
\`\`\`css
h1 {
  color: var(--colors-text-primary);
  font-size: var(--typography-font-size-heading);
}
\`\`\`

### Error 4: Ambiguous Array Path

**❌ FAILS VALIDATION:**
\`\`\`handlebars
{{#each skills}}
  <span data-editable data-path="skills.name">{{name}}</span>
{{/each}}
\`\`\`
**Error**: "Ambiguous data-path "skills.name" found inside {{#each}} loop. Must include index"

**✅ CORRECT:**
\`\`\`handlebars
{{#each skills}}
  <div data-deletable-item>
    <span data-editable data-path="skills.{{@index}}.name">{{name}}</span>
  </div>
{{/each}}
\`\`\`

---

## Example 7: Handling Optional Fields with Conditional Rendering

**Problem:** Optional fields showing empty commas or separators when data is missing.

**❌ INVALID - Unconditional separators:**
\`\`\`handlebars
{{#each awards}}
  <div data-deletable-item>
    <h3 data-editable data-path="awards.{{@index}}.name">{{name}}</h3>
    <p>
      <span data-editable data-path="awards.{{@index}}.awarding_body">{{awarding_body}}</span>, 
      <span data-editable data-path="awards.{{@index}}.date_awarded">{{date_awarded}}</span>
    </p>
  </div>
{{/each}}
\`\`\`
**Problem:** If \`awarding_body\` is empty, displays ", 2023" with leading comma

**✅ VALID - Conditional separators:**
\`\`\`handlebars
{{#each awards}}
  <div data-deletable-item>
    <h3 data-editable data-path="awards.{{@index}}.name">{{name}}</h3>
    {{#if awarding_body}}
      <p>
        <span data-editable data-path="awards.{{@index}}.awarding_body">
          {{awarding_body}}
        </span>{{#if date_awarded}}, {{/if}}
        {{#if date_awarded}}
          <span data-editable data-path="awards.{{@index}}.date_awarded">
            {{date_awarded}}
          </span>
        {{/if}}
      </p>
    {{else}}
      {{#if date_awarded}}
        <p data-editable data-path="awards.{{@index}}.date_awarded">
          {{date_awarded}}
        </p>
      {{/if}}
    {{/if}}
  </div>
{{/each}}
\`\`\`
**Result:** Comma only appears when both fields exist, no orphaned separators

**Same pattern applies to:**
- Publications (publisher_or_conference, publication_date)
- Certifications (issuing_organization, date_obtained)
- Any section with multiple optional fields

---

## Example 8: Skills Section - Singleton vs Array

**Note:** Skills section can be rendered as either singleton (summary_text) or categorized array.

**Option 1: Simple Skills Summary (Singleton):**
\`\`\`handlebars
<h2 data-editable data-path="section_metadata.skills.title">
  {{section_metadata.skills.title}}
</h2>
<p data-editable data-path="skills.summary_text">
  {{skills.summary_text}}
</p>
\`\`\`

**Option 2: Categorized Skills (Array):**
\`\`\`handlebars
<h2 data-editable data-path="section_metadata.skills.title">
  {{section_metadata.skills.title}}
</h2>
{{#each skills.categorized}}
  <div data-deletable-item>
    <h3 data-editable data-path="skills.categorized.{{@index}}.category_name">
      {{category_name}}
    </h3>
    <p data-editable data-path="skills.categorized.{{@index}}.skill_list">
      {{skill_list}}
    </p>
  </div>
{{/each}}
\`\`\`

**Remember:** Start directly with content in both cases

---

## Example 9: Complete Valid Section (Education)

This shows a complete, validation-compliant section:

\`\`\`handlebars
<h2 data-editable data-path="section_metadata.education.title">
  {{section_metadata.education.title}}
</h2>

{{#each education}}
  <article class="education-item" data-deletable-item>
    <h3 data-editable data-path="education.{{@index}}.degree_name">
      {{degree_name}}
    </h3>
    <p data-editable data-path="education.{{@index}}.institution_name">
      {{institution_name}}
    </p>
    <p data-editable data-path="education.{{@index}}.end_date">
      {{end_date}}
    </p>
    {{#if description}}
      <p data-editable data-path="education.{{@index}}.description">
        {{description}}
      </p>
    {{/if}}
  </article>
{{/each}}
\`\`\`

**Validation Checklist:**
- ✅ Content starts directly (no outer wrapper)
- ✅ Keep sections minimal - just the content
- ✅ All editable elements have data-editable and data-path
- ✅ Rule of One: Each element has only one expression
- ✅ Array items use {{@index}} in paths
- ✅ Single container with data-deletable-item per loop item
- ✅ All user data wrapped in editable elements
- ✅ Conditional rendering with {{#if}} properly closed

---

## Example 10: Using list_sections to Check Status

**Scenario:** Check which sections are filled before making changes.

\`\`\`
Call: list_sections({ template_id: "abc123" })
Response: {
  sections: [
    { name: "about_me", filled: true, hasCustomCss: false, type: "singleton" },
    { name: "summary", filled: true, hasCustomCss: false, type: "singleton" },
    { name: "experience", filled: true, hasCustomCss: true, type: "array" },
    { name: "education", filled: false, hasCustomCss: false, type: "array" },
    { name: "projects", filled: false, hasCustomCss: false, type: "array" },
    { name: "skills", filled: true, hasCustomCss: false, type: "singleton" },
    { name: "certifications", filled: false, hasCustomCss: false, type: "array" },
    { name: "awards", filled: false, hasCustomCss: false, type: "array" },
    { name: "publications", filled: false, hasCustomCss: false, type: "array" },
    { name: "volunteer_experience", filled: false, hasCustomCss: false, type: "array" },
    { name: "languages", filled: false, hasCustomCss: false, type: "singleton" }
  ]
}
\`\`\`

**Response:**
"The template currently has 4 sections filled (about_me, summary, experience, skills) and 7 empty sections. The experience section has custom CSS applied. I'll focus on filling the empty sections next."
`;
