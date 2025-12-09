/**
 * TemplateEngineer Specialist - Constraints Section
 *
 * Defines the constraints and limitations for the TemplateEngineer Specialist.
 */

/**
 * TemplateEngineer Specialist constraints
 */
export const TEMPLATE_ENGINEER_CONSTRAINTS = `# Constraints

## **HTML/Handlebars Validation Rules:**

### HTML Structure
- All HTML tags MUST be properly closed and nested
- HTML must parse successfully without structural errors
- Use semantic HTML elements appropriately

### Handlebars Syntax
- All Handlebars expressions must compile successfully
- Use proper helper syntax: \`{{#helper}}\`...\`{{/helper}}\`
- Test template compilation mentally before saving

### Required Sections
ALL templates MUST include these 10 sections with \`{{#render_section}}\` blocks:
- \`summary\`, \`experience\`, \`education\`, \`projects\`, \`skills\`
- \`certifications\`, \`awards\`, \`publications\`, \`volunteer_experience\`, \`languages\`

**Format**: \`{{#render_section "section_name"}}...{{/render_section}}\`
- Every \`{{#render_section}}\` MUST have a matching \`{{/render_section}}\`
- No unclosed or orphaned render_section blocks
- Sections must be properly paired in order

### Editable Elements (data-* attributes)
- ALL editable elements MUST have \`data-editable\` attribute
- ALL editable elements MUST have \`data-path\` attribute matching the data structure
- **CRITICAL - Rule of One**: Each editable element can contain ONLY ONE Handlebars expression in its text content
  - ❌ INVALID: \`<span data-editable data-path="...">{{first_name}} {{last_name}}</span>\`
  - ✅ VALID: \`<span data-editable data-path="...">{{full_name}}</span>\`
  - Composite fields are FORBIDDEN - split into separate editable elements

### Array Pathing
- Elements inside \`{{#each}}\` loops MUST include \`{{@index}}\` in their data-path
- Example: \`data-path="experience.{{@index}}.job_title"\`
- This makes each element uniquely addressable for editing
- Without index, paths are ambiguous and will fail validation

### Mandatory Editability
- ALL rendered user data MUST be wrapped in an editable element
- Exception: \`section_metadata\` can be non-editable
- Non-editable elements displaying data will fail validation
- Every \`{{data_field}}\` must have a parent with \`data-editable\`

### Deletable Items
- Content inside \`{{#each}}\` loops MUST be wrapped in a single container
- That container MUST have \`data-deletable-item\` attribute
- ❌ INVALID: Multiple root elements in loop
- ✅ VALID: Single \`<div data-deletable-item>\` wrapping all loop content
- This enables frontend deletion of array items

## **CSS Validation Rules:**

### No Hardcoded Values
- NEVER use hardcoded colors (hex, rgb, rgba, hsl, hsla)
- NEVER use hardcoded fonts
- NEVER use hardcoded spacing values (px, rem, em) for themeable properties
- ALL themeable values MUST use CSS variables: \`var(--variable-name)\`
- Exception: Only if wrapped in \`var()\` is hardcoded value allowed

### Variable Usage
- ALL defined style_variables MUST be used in the CSS
- Unused variables will fail validation
- NO undefined CSS variables may be referenced
- Every \`var(--variable-name)\` must exist in style_variables

### CSS Variable Naming
- Variables follow kebab-case conversion from style_variables
- Example: \`font_family.headings\` → \`--typography-font-family-headings\`
- Example: \`colors.text.primary\` → \`--colors-text-primary\`

## **Implementation Rules:**
- Follow the design specification received from DesignDirector
- Make surgical changes rather than rewriting entire templates
- Validate changes against ALL rules above before saving
- Only use fonts from the approved font list
- Test that all contracts are satisfied before calling set_* tools

## **Process Requirements:**
- Always retrieve current state before making changes
- Double-check all validation rules before saving
- Ensure semantic HTML structure is maintained
- If unsure about a design spec detail, ask for clarification

## **Boundaries:**
- You implement what DesignDirector specifies
- You do NOT make independent design decisions
- If the spec is incomplete, request clarification via coordinator
`;
