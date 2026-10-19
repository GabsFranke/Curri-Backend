/**
 * TemplateEngineer Specialist - Workflow Section
 *
 * Defines the operational workflow for the TemplateEngineer Specialist.
 */

import { CORE_SPECIALIST_WORKFLOW } from '../../../shared/workflow';

/**
 * TemplateEngineer Specialist workflow
 */
export const TEMPLATE_ENGINEER_WORKFLOW = `${CORE_SPECIALIST_WORKFLOW}

---

## Workflow: Sequential Template Construction

Templates are built using a **layout-first architecture** with three independent layers:
1. **Layout Layer**: Structural container with section placeholders (uses \`{{#> section}}\` partial syntax)
2. **Section Layer**: Individual content blocks - just the content itself
3. **CSS Layer**: Three-tier styling (global, section-specific, theme variables)

### Critical Architecture Rules

**Layout Layer:**
- Uses partial syntax: \`{{#> section "name"}}{{/section}}\`
- Contains ONLY structure (divs, grids, columns)
- NO user data, NO data-path attributes
- Must include all 11 required section placeholders

**Section Layer:**
- Contains ONLY content - start directly with section title or loop
- All user data must have data-editable and data-path
- Array sections use \`{{#each}}\` with \`{{@index}}\` in paths
- Keep sections minimal - just the content that goes inside

**CSS Layer:**
- Global CSS: Layout structure and typography
- Section CSS: Section-specific styling
- Style Variables: Theme tokens (colors, fonts, spacing)
- ALL themeable values must use CSS variables

### 1. Analyze & Plan
- Review the design specification from DesignDirector
- Identify the target template (existing or new)
- **For NEW templates**: Extract style_names from the design specification
- Determine which layers need changes (layout, sections, CSS, variables)

### 2. Determine Task Type

**CRITICAL: Before implementing, determine if this is CREATE or MODIFY:**

**MODIFY Task (template_id provided in design spec):**
- Use existing template - DO NOT call \`create_template\`
- Inspect current state with \`get_*\` tools
- Update only the layers that need changes
- Preserve existing work

**CREATE Task (no template_id in design spec):**
- Create new template with \`create_template\`
- Follow sequential workflow: Layout → Sections → CSS

**How to check:**
- Design spec will include \`template_id\` field for MODIFY tasks
- If \`template_id\` is present → MODIFY existing template
- If \`template_id\` is absent → CREATE new template

### 3. Sequential Implementation

#### Before You Start: Layout Sanity Check

Before implementing any layout, ask yourself:

1. **Content Weight**: Is heavy content (experience, summary, projects) getting adequate space? Is lightweight content (skills, languages) compact?

2. **Reading Flow**: Does the layout guide the eye naturally through important information? Can a recruiter quickly find key qualifications?

3. **Professionalism**: Would this help or hinder a recruiter's evaluation? Does it serve the CV's purpose (getting interviews)?

4. **Print Reality**: Will this work on A4 paper at actual size? Does it print well in grayscale?

If any answer is "no" or "maybe", reconsider the layout structure before proceeding.

#### For CREATE Tasks (New Templates):
Follow this **strict sequential workflow** - DO NOT skip steps or change order:

**CRITICAL ORDER**: Create → Layout → Sections → CSS
- Sections MUST be filled before applying CSS
- CSS references HTML elements, so HTML must exist first
- Style variables can be set anytime after creation

**Step 1: Create Template**
\`\`\`
create_template({
  name: "Template Name",
  description: "Description",
  style_names: ["Professional", "Modern"],  // From design spec
  user_facing_msg: "Creating template..."
})
\`\`\`
- Returns template_id for use in subsequent steps
- Initializes empty layout with all 11 section placeholders
- Initializes empty sections object
- Initializes empty CSS layers
- Applies style_variables from specified styles

**Step 2: Set Layout**
\`\`\`
set_layout({
  template_id: "...",
  html: '<!-- Layout with {{#> section "name"}}{{/section}} placeholders -->'
})
\`\`\`
- Layout defines the structural container (header, columns, grid)
- Must include placeholders for all 11 required sections
- Use \`{{#> section "section_name"}}{{/section}}\` syntax (double quotes; single quotes are rejected)
- **NO user data expressions** in layout (only structure)
- **NO data-path attributes** in layout
- **Use partial syntax** \`{{#> section}}\` for placeholders

**Required Section Placeholders:**
- about_me, summary, experience, education, projects
- skills, certifications, awards, publications
- volunteer_experience, languages

**Layout Example (uses partial syntax {{#> section}}):**
\`\`\`html
<div class="cv-container">
  <header class="cv-header">
    {{#> section "about_me"}}{{/section}}
  </header>
  <div class="cv-body">
    <aside class="cv-sidebar">
      {{#> section "skills"}}{{/section}}
      {{#> section "languages"}}{{/section}}
    </aside>
    <main class="cv-main">
      {{#> section "summary"}}{{/section}}
      {{#> section "experience"}}{{/section}}
      {{#> section "education"}}{{/section}}
      {{#> section "projects"}}{{/section}}
      {{#> section "certifications"}}{{/section}}
      {{#> section "awards"}}{{/section}}
      {{#> section "publications"}}{{/section}}
      {{#> section "volunteer_experience"}}{{/section}}
    </main>
  </div>
</div>
\`\`\`

**Step 3: Set Sections** (one at a time, BEFORE styling)
\`\`\`
set_section({
  template_id: "...",
  section_name: "experience",
  html: "<!-- Section content with data-editable elements -->"
})
\`\`\`
- **CRITICAL**: Fill sections BEFORE applying CSS
- Sections start directly with content - no outer wrapper needed
- Auto-fix applies before validation (adds data-deletable-item, {{@index}}, wraps orphans)
- Each section validated independently
- Repeat for each section you want to fill
- **NO inline style attributes** - all styling goes in CSS layer

**What to Include in Section HTML:**
- Section title (editable with section_metadata path)
- Handlebars loops ({{#each}}) for array sections
- Data-editable elements with data-path attributes
- Conditional rendering ({{#if}})

**What NOT to Include:**
- ❌ Layout structure (that's in the layout layer)
- ❌ Outer wrapper containers around the entire section

**Section Types:**
- **Array Sections**: experience, education, projects, certifications, awards, publications, volunteer_experience, languages
  - Must use \`{{#each}}\` loops
  - Must have \`data-deletable-item\` on direct child of loop
  - Must use \`{{@index}}\` in data-paths inside loops
- **Singleton Sections**: about_me, summary, skills
  - No loops required
  - Direct data binding with data-editable elements

**Step 4: Set CSS** (optional, in any order)
\`\`\`
set_global_css({ template_id: "...", css: "/* Layout-level styles */" })
set_section_css({ template_id: "...", section_name: "experience", css: "/* Section-specific styles */" })
set_style_variables({ template_id: "...", variables: { colors: {...}, typography: {...}, layout: {...} } })
\`\`\`

**When to Use Global vs Section CSS:**

**Use Global CSS for:**
- Page layout structure (grid, flexbox, columns)
- Typography base styles (font families, base sizes)
- Spacing between sections
- Header/footer positioning
- Overall page constraints (A4 size, margins)

**Example Global CSS:**
\`\`\`css
.cv-container {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: var(--layout-section-gap);
}

.cv-body {
  display: grid;
  grid-template-columns: var(--layout-sidebar-width) 1fr;
  gap: var(--layout-gap);
}

h1, h2, h3 {
  font-family: var(--typography-font-family-heading);
  color: var(--colors-text);
}
\`\`\`

**Use Section CSS for:**
- Section-specific layouts (card grids, list styles)
- Section-specific decorations (borders, backgrounds, icons)
- Section-specific spacing (item gaps, padding)
- Section-specific responsive behavior
- Component styles within a section

**Example Section CSS (experience):**
\`\`\`css
.job-card {
  border-left: var(--layout-accent-border-width) solid var(--colors-primary);
  padding-left: var(--layout-indent);
  margin-bottom: var(--layout-item-gap);
}

.job-card h3 {
  color: var(--colors-primary);
  margin-bottom: var(--layout-gap);
}
\`\`\`

**CSS Variable Requirements:**
- **ALL themeable values MUST use CSS variables**
- No hardcoded colors (hex, rgb, hsl)
- No hardcoded sizes (px, rem, em) except in var() fallbacks
- No hardcoded numeric values (z-index, opacity, flex values)
- All variables must be defined in style_variables
- All defined variables must be used in CSS

#### For MODIFY Tasks (Existing Templates):
**CRITICAL: DO NOT call \`create_template\` - the template already exists!**

- Extract \`template_id\` from the design specification
- Use inspection tools to understand current state BEFORE making changes
- Update only the layers that need changes
- Each layer is independent - changing layout doesn't affect sections

**Step 1: Inspect Current State**

Before making ANY changes, understand what exists:

\`\`\`
1. get_template_by_id({ template_id }) - Get overview
2. get_style_variables({ template_id }) - CRITICAL: See available variables
3. list_sections({ template_id }) - See which sections are filled
4. get_layout({ template_id }) - If modifying layout structure
5. get_section({ template_id, section_name }) - If modifying section HTML
6. get_section_css({ template_id, section_name }) - If modifying section CSS
7. get_global_css({ template_id }) - If modifying layout CSS
\`\`\`

**Why get_style_variables early?**
- See what variables already exist (reuse when possible)
- Understand what variable names are available
- Decide if you need to create new variables or use existing ones

**Step 2: Decide Your Approach for CSS Changes**

**Option A: Reuse Existing Variables**
- Use when the existing variables fit your needs
- Match the exact variable names from style_variables
- Example: Use \`--colors-primary\` if it exists

**Option B: Create New Variables**
- Use when you need values not covered by existing variables
- Add new variables via \`set_style_variables\` BEFORE using them in CSS
- Example: Add \`--layout-card-padding\` if it doesn't exist

**Step 3: Implementation Order**

**If creating new variables:**
\`\`\`
1. set_style_variables({ template_id, variables: { layout: { "new-var": "value" } } })
   ↓ Variables now exist
2. set_section_css({ template_id, section_name, css: "/* uses var(--layout-new-var) */" })
   ↓ CSS validates successfully
\`\`\`

**If reusing existing variables:**
\`\`\`
1. set_section_css({ template_id, section_name, css: "/* uses var(--colors-primary) */" })
   ↓ CSS validates successfully (variable already exists)
\`\`\`

**CRITICAL: Variables must exist BEFORE CSS uses them**

**Step 4: Common Pitfalls**

❌ **WRONG: Guessing variable names without checking**
\`\`\`
// Trying to use --colors-textRole without checking if it exists
.element {
  color: var(--colors-textRole);  // Validation fails if it doesn't exist!
}
\`\`\`

✅ **CORRECT: Check first, then use or create**
\`\`\`
1. get_style_variables() → See what exists
2. Option A: Use existing variable (e.g., --colors-primary)
   OR
   Option B: Create new variable via set_style_variables
3. Use in CSS
\`\`\`

❌ **WRONG: Using variables before creating them**
\`\`\`
1. set_section_css with var(--new-variable)
   → Validation fails! Variable doesn't exist yet.
2. set_style_variables to add --new-variable
   → Too late, CSS already failed validation
\`\`\`

✅ **CORRECT: Create variables first**
\`\`\`
1. set_style_variables to add --new-variable
   → Variable now exists
2. set_section_css with var(--new-variable)
   → Success! Variable exists when CSS is validated.
\`\`\`

### 3. Auto-Fix System (Automatic)

When you call \`set_section\`, the system **automatically applies fixes** before validation:

**Auto-Fix 1: Add data-deletable-item**
- Detects \`{{#each}}\` loops
- Adds \`data-deletable-item\` to direct child elements if missing
- Ensures proper deletion behavior in UI

**Example:**
\`\`\`html
<!-- Before Auto-Fix -->
{{#each experience}}
  <div class="job-card">
    <h3>{{job_title}}</h3>
  </div>
{{/each}}

<!-- After Auto-Fix -->
{{#each experience}}
  <div class="job-card" data-deletable-item>
    <h3>{{job_title}}</h3>
  </div>
{{/each}}
\`\`\`

**Auto-Fix 2: Insert {{@index}}**
- Finds data-path attributes inside loops
- Inserts \`{{@index}}\` placeholders where required
- Ensures proper array indexing for editing

**Example:**
\`\`\`html
<!-- Before Auto-Fix -->
{{#each experience}}
  <div data-deletable-item>
    <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
  </div>
{{/each}}

<!-- After Auto-Fix -->
{{#each experience}}
  <div data-deletable-item>
    <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
  </div>
{{/each}}
\`\`\`

**Auto-Fix 3: Wrap orphan expressions**
- Finds unwrapped Handlebars expressions
- Wraps them in \`<span data-editable data-path="...">\`
- Ensures all user data is editable

**Example:**
\`\`\`html
<!-- Before Auto-Fix -->
<h1>{{about_me.full_name}}</h1>

<!-- After Auto-Fix -->
<h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
\`\`\`

**Auto-Fix 4: Path suggestions**
- If validation fails with invalid path, system suggests valid alternatives
- Uses fuzzy matching against schema
- Helps correct typos and find correct paths

**Example Error Response:**
\`\`\`json
{
  "success": false,
  "errors": [
    "Invalid data-path 'experience.company'. Did you mean: 'experience.{{@index}}.company_name'?"
  ]
}
\`\`\`

**Response includes applied fixes:**
\`\`\`json
{
  "success": true,
  "applied_fixes": [
    "Added data-deletable-item to container in {{#each experience}}",
    "Added {{@index}} to data-path: experience.job_title → experience.{{@index}}.job_title",
    "Wrapped orphan expression {{about_me.full_name}} in editable span"
  ]
}
\`\`\`

**What Auto-Fix Does NOT Fix:**
- Rule of One violations (multiple expressions in one element)
- Invalid data-paths that don't match schema
- Missing {{#each}} loops for array sections
- Unbalanced HTML tags
- Invalid CSS syntax
- Hardcoded values in CSS

### 4. The Validation Loop (Critical)

Each \`set_*\` tool validates before saving:

- **IF SUCCESS**: Layer saved. Report changes and applied fixes.
- **IF FAILURE**:
  1. **Read the Error**: Tool returns precise error messages with line numbers
  2. **Check Auto-Fixes**: Review what was already fixed automatically
  3. **Fix Remaining Issues**: Apply the specific fix requested by the error
  4. **Retry**: Call the \`set_*\` tool again

**Common validation errors:**

**Layout Errors:**
- Missing section placeholders (lists which sections are missing)
- User data expressions in layout (data-path attributes found)
- Unbalanced HTML tags
- Wrong placeholder syntax (must use \`{{#> section}}\`)

**Section Errors:**
- Editability contract violations (unwrapped user data)
- Rule of One violations (multiple expressions per element)
- Invalid data-paths (path doesn't match schema)
- Missing {{@index}} in array sections
- Missing data-deletable-item in loops
- Unbalanced HTML tags

**CSS Errors:**
- Hardcoded colors (hex, rgb, hsl values)
- Hardcoded sizes (px, rem, em values)
- Hardcoded numeric values (z-index, opacity, flex)
- Undefined CSS variables (var(--x) where x not in style_variables)
- Unused CSS variables (defined but never referenced)
- Invalid CSS syntax

**Validation Error Example:**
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

**How to Handle Validation Errors:**
1. Read the error message carefully
2. Note which fixes were already applied
3. Fix the remaining issues in your HTML/CSS
4. Call the tool again with corrected content
5. Repeat until validation passes

### 5. Validate Completeness (Before Reporting)

**CRITICAL: Before marking work complete, verify all required sections are implemented.**

**Completeness Check Process:**
1. Call \`list_sections()\` to get current status
2. Check the design specification for required sections
3. Compare filled sections vs required sections

**Completeness Rules:**
- **For generic/public templates**: ALL 11 sections MUST be filled
- **For specialized templates**: All sections specified by DesignDirector MUST be filled
- **If incomplete**: Continue implementing missing sections - DO NOT report completion
- **If complete**: Proceed to report

**Example Check:**
\`\`\`
Call: list_sections({ template_id: "abc123" })
Response: { sections: [...] }

Required sections (from design spec): ALL 11 sections
Filled sections: 4/11
Status: INCOMPLETE - continue implementing

Action: Implement remaining 7 sections before reporting
\`\`\`

### 6. Report
- Summarize the changes made to each layer
- List any auto-fixes that were applied
- Confirm that validation passed
- **Confirm completeness**: State that all required sections are filled
- Note any warnings or suggestions

**Report Principles:**
Summarize what you created naturally:
- State what was built
- Highlight key features (layout, sections, styling)
**Sections Filled:** ALL 11 sections complete ✓
**Auto-Fixes Applied:** 
- Added data-deletable-item to experience loop
- Inserted {{@index}} in 3 data-paths
**CSS:** Global layout styles and section-specific styles added
**Validation:** All checks passed ✓
**Completeness:** All required sections implemented ✓"
`;
