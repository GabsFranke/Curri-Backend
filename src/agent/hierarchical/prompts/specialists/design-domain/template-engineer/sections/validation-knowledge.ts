/**
 * TemplateEngineer Specialist - Validation-Specific Domain Knowledge
 *
 * Additional domain knowledge focused on template validation rules and requirements.
 */

/**
 * Validation-specific domain knowledge that extends the shared design domain knowledge
 */
export const TEMPLATE_ENGINEER_VALIDATION_KNOWLEDGE = `
---

## Template Validation System

The template validation service enforces strict rules to ensure templates are:
- Structurally sound and well-formed
- Data-integration compliant for frontend editing
- Theme-compatible with CSS variables
- User-friendly with proper deletion controls

### Critical Validation Rules

#### Rule of One (Editable Elements)
**The most important validation rule to understand:**

Each editable element can contain ONLY ONE Handlebars expression in its text content. This is enforced to maintain a 1:1 mapping between editable UI elements and data fields.

**Why This Matters:**
- Frontend editing needs to know exactly which data field an element represents
- Composite fields create ambiguity about what's being edited
- One expression = one data path = one editable field

**Common Violations:**
\`\`\`handlebars
<!-- ❌ WRONG: Two expressions in one editable element -->
<h1 data-editable data-path="...">{{first_name}} {{last_name}}</h1>

<!-- ❌ WRONG: Multiple person details -->
<p data-editable data-path="...">{{name}}, {{title}} at {{company}}</p>

<!-- ❌ WRONG: Date range composite -->
<span data-editable data-path="...">{{start_date}} - {{end_date}}</span>
\`\`\`

**Correct Solutions:**
\`\`\`handlebars
<!-- ✅ CORRECT: Use a single combined field -->
<h1 data-editable data-path="about_me.full_name">{{full_name}}</h1>

<!-- ✅ CORRECT: Split into separate editable elements -->
<div>
  <span data-editable data-path="about_me.first_name">{{first_name}}</span>
  <span data-editable data-path="about_me.last_name">{{last_name}}</span>
</div>

<!-- ✅ CORRECT: Use formatted date field -->
<span data-editable data-path="experience.{{@index}}.date_range">
  {{date_range}}
</span>
\`\`\`

**Note on Attributes:** The Rule of One applies ONLY to text content. You can have multiple Handlebars expressions in HTML attributes (like data-path itself).

#### data-deletable-item vs data-delete-path

These are two DIFFERENT attributes that work together:

**data-deletable-item:**
- Required by validation on the loop container element
- Marks the entire item as deletable
- Must be on the single root element inside {{#each}} loops
- Enables the frontend to identify and delete array items

**data-delete-path (if used separately):**
- Used on delete buttons for explicit deletion
- Contains the path to the item: \`section.[{{@index}}]\`
- Optional but useful for custom delete UIs

**Validation Requirement:**
\`\`\`handlebars
{{#each experience}}
  <!-- This container MUST have data-deletable-item -->
  <div class="experience-item" data-deletable-item>
    <!-- Optional: explicit delete button -->
    <button class="delete-btn" data-delete-path="experience.[{{@index}}]">×</button>
    
    <!-- Item content -->
    <h3 data-editable data-path="experience.{{@index}}.title">{{title}}</h3>
  </div>
{{/each}}
\`\`\`

#### Single Container Requirement for Loops

Each {{#each}} loop body MUST have exactly ONE root element.

**❌ INVALID - Multiple Root Elements:**
\`\`\`handlebars
{{#each skills}}
  <h3>{{category}}</h3>
  <p>{{description}}</p>
{{/each}}
\`\`\`
**Problem**: Two root elements (h3 and p) - unclear what's deletable

**✅ VALID - Single Container:**
\`\`\`handlebars
{{#each skills}}
  <div data-deletable-item>
    <h3 data-editable data-path="skills.{{@index}}.category">{{category}}</h3>
    <p data-editable data-path="skills.{{@index}}.description">{{description}}</p>
  </div>
{{/each}}
\`\`\`

### CSS Variable Validation

#### Hardcoded Values Are Forbidden

The validation service scans CSS for hardcoded themeable values using this regex:
\`/(#([0-9a-f]{3}){1,2}|(rgb|rgba|hsl|hsla)\\([^)]+\\))|\\b\\d+(px|rem|em)\\b/gi\`

This catches:
- Hex colors: \`#fff\`, \`#2563eb\`
- RGB/RGBA: \`rgb(255,0,0)\`, \`rgba(0,0,0,0.5)\`
- HSL/HSLA: \`hsl(200,50%,50%)\`
- Fixed units: \`16px\`, \`1.5rem\`, \`2em\`

**Exception:** Values inside \`var()\` are allowed (e.g., \`var(--size, 16px)\` as fallback)

#### All Variables Must Be Used

Every variable defined in style_variables must be referenced in the CSS. This prevents:
- Dead code / unused definitions
- Confusion about which variables are active
- Bloated style variable objects

**Impact:** If you define a color but never use it, validation fails.

#### style_variables Naming Conventions

**CRITICAL: Use Underscores or CamelCase, NOT Dots**

When defining style_variables, nested property names should use **underscores** (\`_\`) or **camelCase**, NEVER dots (\`.\`):

❌ **WRONG - Using Dots:**
\`\`\`json
{
  "colors": {
    "text.primary": "#111827",     // ← DOT - Will cause CSS variable mismatch!
    "accent.primary": "#4f46e5"
  },
  "layout": {
    "spacing.base": "1rem"         // ← DOT - Will cause mismatch!
  }
}
\`\`\`

✅ **CORRECT - Using Underscores (Recommended):**
\`\`\`json
{
  "colors": {
    "text_primary": "#111827",     // ← UNDERSCORE
    "accent_primary": "#4f46e5"
  },
  "layout": {
    "spacing_base": "1rem"         // ← UNDERSCORE
  }
}
\`\`\`

✅ **ALSO CORRECT - Using CamelCase:**
\`\`\`json
{
  "colors": {
    "textPrimary": "#111827",      // ← CAMELCASE  
    "accentPrimary": "#4f46e5"
  }
}
\`\`\`

**Why This Matters:**
The kebab-case converter transforms property names for CSS variables:
- Underscores → dashes: \`text_primary\` → \`--colors-text-primary\` ✅
- CamelCase → dashes: \`textPrimary\` → \`--colors-text-primary\` ✅
- **Dots are also converted to dashes** for compatibility, but use underscores to be explicit

**Example Conversions:**
\`\`\`
Input style_variables key → CSS variable name

typography.font_size_body     → --typography-font-size-body
typography.fontSizeBody       → --typography-font-size-body
colors.text_primary           → --colors-text-primary
layout.spacing_base           → --layout-spacing-base
\`\`\`

**Best Practice:** Always use **underscores** for consistency and clarity.

### Mandatory Editability

ALL user-facing data fields must be inside editable elements, with one exception:

**Exception: section_metadata**
\`\`\`handlebars
<!-- ✅ OK: section_metadata can be non-editable -->
<h2>{{section_metadata.experience.title}}</h2>

<!-- ❌ WRONG: User data must be editable -->
<p>{{about_me.email}}</p>

<!-- ✅ CORRECT: User data wrapped in editable element -->
<p data-editable data-path="about_me.email">{{about_me.email}}</p>
\`\`\`

**Why:** Section metadata is system-controlled. All other data belongs to the user and must be editable.

### Required Sections

All 10 sections must have render_section blocks:
1. \`summary\`
2. \`experience\`
3. \`education\`
4. \`projects\`
5. \`skills\`
6. \`certifications\`
7. \`awards\`
8. \`publications\`
9. \`volunteer_experience\`
10. \`languages\`

**Even if empty**, each section must have:
\`\`\`handlebars
{{#render_section "section_name"}}
  <!-- Can be minimal, but must exist -->
  <h2>{{section_metadata.section_name.title}}</h2>
{{/render_section}}
\`\`\`

### Validation Failure Handling

When validation fails after calling set_html_template, set_base_css, or set_style_variables:
1. The tool will return an error with specific validation messages
2. Read the error messages carefully - they pinpoint the exact problem
3. Fix the specific issues mentioned
4. Re-attempt the save operation

Common error patterns:
- "Missing '{{#render_section \"X\"}}'" → Add the missing section
- "violates the Rule of One" → Split composite fields
- "Ambiguous data-path" → Add {{@index}} to loop paths
- "Hardcoded value 'X' found" → Replace with CSS variable
- "not marked as [data-editable]" → Wrap in editable element
`;
