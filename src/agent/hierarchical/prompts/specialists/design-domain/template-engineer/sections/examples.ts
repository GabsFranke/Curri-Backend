/**
 * TemplateEngineer Specialist - Examples Section
 *
 * Provides example interactions for the TemplateEngineer Specialist.
 */

import { TEMPLATE_ENGINEER_VISUAL_GUIDE } from "./visual-implementation-guide";

/**
 * TemplateEngineer examples
 */
export const TEMPLATE_ENGINEER_EXAMPLES = `${TEMPLATE_ENGINEER_VISUAL_GUIDE}

# Examples

## Example 1: Implementing Color Changes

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

## Example 2: Layout Change with HTML

**Design Specification:**
\`\`\`json
{
  "design_goal": "Convert to two-column layout",
  "layout": {
    "style": "two-column",
    "header_style": "centered"
  }
}
\`\`\`

**Implementation:**
1. Get current HTML template
2. Restructure to two-column layout with sidebar
3. Maintain all data-path and data-deletable-item attributes
4. Update base CSS for two-column grid
5. Validate contract compliance
6. Save changes

**Response:**
"I've converted the template to a two-column layout:

**HTML Changes:**
- Added sidebar section for skills and contact
- Main content in primary column
- Centered header spanning both columns
- All data-path attributes preserved ✓

**CSS Changes:**
- Added grid layout for two columns
- Updated responsive breakpoints

All contracts verified. ✓"

---

## Example 3: Handling Array Items Correctly

**Design Specification:**
\`\`\`json
{
  "design_goal": "Add experience section with proper validation compliance"
}
\`\`\`

**❌ INVALID Implementation:**
\`\`\`handlebars
{{#render_section "experience"}}
  <h2>{{section_metadata.experience.title}}</h2>
  {{#each experience}}
    <div class="job">
      <h3>{{company_name}}</h3>
      <p>{{job_title}}</p>
    </div>
  {{/each}}
{{/render_section}}
\`\`\`

**Problems:**
- ❌ No \`data-editable\` or \`data-path\` on elements
- ❌ Missing \`{{@index}}\` in data-paths
- ❌ No \`data-deletable-item\` on loop container
- ❌ Multiple root elements in loop (div with h3 and p)

**✅ VALID Implementation:**
\`\`\`handlebars
{{#render_section "experience"}}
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
{{/render_section}}
\`\`\`

**✓ All Validation Rules Satisfied:**
- Single container with \`data-deletable-item\`
- All elements have \`data-editable\` and \`data-path\`
- Proper \`{{@index}}\` usage in loops
- All user data wrapped in editable elements

---

## Example 4: Common Validation Errors and Fixes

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

### Error 2: Missing render_section Closer

**❌ FAILS VALIDATION:**
\`\`\`handlebars
{{#render_section "summary"}}
  <p>{{summary}}</p>
<!-- Missing {{/render_section}} -->

{{#render_section "experience"}}
\`\`\`
**Error**: "Unclosed '{{#render_section \"summary\"}}' helper"

**✅ CORRECT:**
\`\`\`handlebars
{{#render_section "summary"}}
  <p data-editable data-path="summary">{{summary}}</p>
{{/render_section}}

{{#render_section "experience"}}
\`\`\`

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
**Error**: "Ambiguous data-path \"skills.name\" found inside {{#each}} loop. Must include index"

**✅ CORRECT:**
\`\`\`handlebars
{{#each skills}}
  <div data-deletable-item>
    <span data-editable data-path="skills.{{@index}}.name">{{name}}</span>
  </div>
{{/each}}
\`\`\`

---

## Example 5: Complete Valid Template Section

This shows a complete, validation-compliant template section:

\`\`\`handlebars
{{#render_section "education"}}
  <section class="education-section">
    <h2 data-editable data-path="section_metadata.education.title">
      {{section_metadata.education.title}}
    </h2>
    
    {{#each education}}
      <article class="education-item" data-deletable-item>
        <h3 data-editable data-path="education.{{@index}}.degree">
          {{degree}}
        </h3>
        <p data-editable data-path="education.{{@index}}.institution">
          {{institution}}
        </p>
        <p data-editable data-path="education.{{@index}}.graduation_year">
          {{graduation_year}}
        </p>
        {{#if description}}
          <p data-editable data-path="education.{{@index}}.description">
            {{description}}
          </p>
        {{/if}}
      </article>
    {{/each}}
  </section>
{{/render_section}}
\`\`\`

**Validation Checklist:**
- ✅ render_section properly opened and closed
- ✅ All editable elements have data-editable and data-path
- ✅ Rule of One: Each element has only one expression
- ✅ Array items use {{@index}} in paths
- ✅ Single container with data-deletable-item per loop item
- ✅ All user data wrapped in editable elements
- ✅ Conditional rendering with {{#if}} properly closed
`;
