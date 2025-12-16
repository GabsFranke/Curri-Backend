/**
 * TemplateEngineer Specialist - Examples Section
 *
 * Focused examples showing workflow, contracts, and error handling.
 * Avoids prescriptive implementation patterns to encourage creative solutions.
 */

/**
 * TemplateEngineer examples
 */
export const TEMPLATE_ENGINEER_EXAMPLES = `# Examples

## Example 1: Sequential Workflow - Creating a New Template

**Design Specification Received:**
"Create a modern professional CV template with two-column layout, styles: Professional + Modern"

**CRITICAL ORDER: Create → Layout → Sections → CSS**

\`\`\`
Step 1: create_template({ 
  name: "...", 
  style_names: ["Professional", "Modern"]  // ✓ MUST include styles
})

Step 2: set_layout({ 
  html: "<!-- Structure with {{#> section}} placeholders -->" 
})

Step 3: set_section({ section_name: "about_me", html: "..." })
        set_section({ section_name: "experience", html: "..." })
        // ... repeat for all required sections

Step 4: set_global_css({ css: "..." })
        set_section_css({ section_name: "experience", css: "..." })
\`\`\`

**❌ WRONG ORDER:**
- CSS before sections (CSS references HTML that doesn't exist yet)
- Skipping style_names (template will have empty variables)
- Content in layout (layout is structure only)

**✅ CORRECT:**
- Always provide style_names from design spec
- Fill sections BEFORE applying CSS
- Layout uses {{#> section}} syntax, no user data

---

## Example 2: Auto-Fix System

**What Auto-Fix Handles:**
- Adds \`data-deletable-item\` to loop containers
- Inserts \`{{@index}}\` in array paths
- Wraps orphan expressions in editable spans

**Response includes applied fixes:**
\`\`\`json
{
  "success": true,
  "applied_fixes": [
    "Added data-deletable-item to container in {{#each experience}}",
    "Added {{@index}} to data-path: experience.job_title → experience.{{@index}}.job_title",
    "Wrapped orphan expression {{section_metadata.experience.title}} in editable span"
  ]
}
\`\`\`

**What Auto-Fix Does NOT Fix:**
- Rule of One violations (multiple expressions in one element)
- Invalid data-paths (must match schema exactly)
- Unbalanced HTML tags
- Hardcoded CSS values

---

## Example 3: Contract Violations and Fixes

### Rule of One Violation
**❌ FAILS:** Multiple expressions in one element
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">
  {{about_me.first_name}} {{about_me.last_name}}
</h1>
\`\`\`

**✅ CORRECT:** Single expression per element
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">
  {{about_me.full_name}}
</h1>
\`\`\`

### Section Content Contract
**❌ FAILS:** Unnecessary outer wrapper
\`\`\`handlebars
<div class="summary-wrapper">
  <p data-editable data-path="summary">{{summary}}</p>
</div>
\`\`\`

**✅ CORRECT:** Start directly with content
\`\`\`handlebars
<p data-editable data-path="summary">{{summary}}</p>
\`\`\`

### Theming Contract
**❌ FAILS:** Hardcoded values
\`\`\`css
h1 {
  color: #2563eb;
  font-size: 24px;
}
\`\`\`

**✅ CORRECT:** CSS variables only
\`\`\`css
h1 {
  color: var(--colors-text-primary);
  font-size: var(--typography-font-size-heading);
}
\`\`\`

### Array Pathing Contract
**❌ FAILS:** Missing {{@index}}
\`\`\`handlebars
{{#each experience}}
  <div data-deletable-item>
    <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
  </div>
{{/each}}
\`\`\`

**✅ CORRECT:** Include {{@index}} in loops
\`\`\`handlebars
{{#each experience}}
  <div data-deletable-item>
    <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
  </div>
{{/each}}
\`\`\`

---

## Example 4: Validation Error Handling

**When validation fails:**
1. Read the error message carefully
2. Note which fixes were already applied by auto-fix
3. Fix the remaining issues
4. Retry the tool call

**Example Error Response:**
\`\`\`json
{
  "success": false,
  "errors": [
    "Element at line 5 violates the Rule of One. It contains 2 Handlebars expressions",
    "Invalid data-path 'experience.company' at line 8. Did you mean 'experience.{{@index}}.company_name'?"
  ],
  "applied_fixes": [
    "Added data-deletable-item to container in {{#each experience}}"
  ]
}
\`\`\`

**Action:** Fix the two errors (Rule of One, invalid path) and call set_section again
`;
