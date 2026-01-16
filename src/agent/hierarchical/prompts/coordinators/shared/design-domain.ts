/**
 * Design Domain - Shared Domain Knowledge
 *
 * Common knowledge about the design domain, template system, and contracts
 * that is shared across all design domain agents (coordinator and specialists).
 */

/**
 * Core template system architecture and contracts
 */
export const DESIGN_DOMAIN_KNOWLEDGE = `# Design Domain Knowledge

## Template System Architecture

Curri uses a two-layer template system for CV generation:

### HTML Layer
- Handlebars templates with data binding
- Structural elements and layout organization
- Data integration and conditional rendering
- Section blocks for modular content

### CSS Layer
- CSS variables for all design tokens (colors, fonts, spacing)
- Theming system for consistent styling
- Responsive design rules
- Automatic variable conversion from nested objects to kebab-case

## Required CV Sections

All templates MUST include these sections with \`render_section\` blocks:
- \`summary\` - Professional summary or objective
- \`experience\` - Work experience entries
- \`education\` - Educational background
- \`projects\` - Personal or professional projects
- \`skills\` - Technical and soft skills
- \`certifications\` - Professional certifications
- \`awards\` - Awards and recognitions
- \`publications\` - Published works
- \`volunteer_experience\` - Volunteer activities
- \`languages\` - Language proficiencies

## CV Data Schema

Templates work with a structured CV data schema:

### Core Sections
- \`about_me\`: Personal information (name, title, contact details, location)
- \`section_metadata\`: Section titles and visibility settings
- Section arrays: \`experience\`, \`education\`, \`projects\`, \`skills\`, etc.

### Data Binding Requirements
- All dynamic content uses Handlebars expressions: \`{{data_path}}\`
- Array items require proper indexing: \`{{experience.[0].title}}\`
- Nested data maintains correct paths
- Conditional rendering uses Handlebars helpers

## Template Contracts

Templates must adhere to four critical contracts:

### Contract 1: Theming System
**Purpose**: Ensure consistent, customizable styling across all templates

**Requirements**:
- All colors MUST use CSS variables (e.g., \`var(--colors-text-primary)\`)
- All fonts MUST use CSS variables (e.g., \`var(--typography-font-family-headings)\`)
- All spacing MUST use CSS variables (e.g., \`var(--layout-spacing-between-sections)\`)
- Variables follow hierarchical naming conventions
- Theme changes propagate automatically without HTML modifications

**Variable Structure**:
\`\`\`
style_variables:
  typography: { font_family, font_weight, font_size, line_height }
  colors: { text, background, accent, borders }
  layout: { 
    page: { margin_top, margin_bottom, margin_left, margin_right, allow_section_breaks, allow_item_breaks },
    spacing, 
    margins, 
    padding 
  }
\`\`\`

**Page Settings** (\`layout.page\`):
- \`margin_top/bottom/left/right\`: Page margins (e.g., "15mm") - white space around CV content
- \`allow_section_breaks\`: Boolean - whether sections can split across pages
- \`allow_item_breaks\`: Boolean - whether individual items can split across pages

### Contract 2: Data Integration
**Purpose**: Ensure proper data binding and dynamic content rendering

**Requirements**:
- All dynamic content uses Handlebars expressions
- Data paths match the CV profile schema exactly
- Conditional rendering uses proper Handlebars helpers (\`{{#if}}\`, \`{{#each}}\`)
- Empty states handled gracefully
- All data-path attributes set correctly for frontend editing

**Example**:
\`\`\`handlebars
<h1 data-path="about_me.full_name">{{about_me.full_name}}</h1>
{{#each experience}}
  <div data-path="experience.[{{@index}}].title">{{title}}</div>
{{/each}}
\`\`\`

### Contract 3: Deletable Items
**Purpose**: Enable users to delete array items from the frontend

**Requirements**:
- All array items MUST have a delete button
- Delete buttons MUST have \`data-delete-path\` attribute
- Path format: \`section_name.[index]\` (e.g., \`experience.[0]\`)
- Delete buttons should be visually subtle but accessible
- Functionality works for all repeating sections

**Example**:
\`\`\`handlebars
{{#each experience}}
  <div class="experience-item">
    <button class="delete-btn" data-delete-path="experience.[{{@index}}]">×</button>
    <!-- item content -->
  </div>
{{/each}}
\`\`\`

### Contract 4: Array Pathing
**Purpose**: Ensure correct data binding for array items and nested structures

**Requirements**:
- Array items use proper indexing: \`[{{@index}}]\`
- Nested arrays maintain correct paths through all levels
- Data binding works at all nesting levels
- Paths are consistent between data-path attributes and Handlebars expressions

**Example**:
\`\`\`handlebars
{{#each projects}}
  <div data-path="projects.[{{@index}}]">
    <h3 data-path="projects.[{{@index}}].name">{{name}}</h3>
    {{#each technologies}}
      <span data-path="projects.[{{@index}}].technologies.[{{@index}}]">{{this}}</span>
    {{/each}}
  </div>
{{/each}}
\`\`\`

## Available Fonts

Templates can ONLY use these font values in style_variables:

**Sans-Serif**:
- 'Inter', sans-serif
- 'Roboto', sans-serif
- 'Open Sans', sans-serif
- 'Lato', sans-serif
- 'Montserrat', sans-serif
- 'Poppins', sans-serif
- 'Raleway', sans-serif

**Serif**:
- 'Merriweather', serif
- 'Playfair Display', serif
- 'Lora', serif
- 'PT Serif', serif
- 'Crimson Text', serif

**Monospace**:
- 'Roboto Mono', monospace
- 'Source Code Pro', monospace
- 'Courier New', monospace

## CSS Variable Conversion

The system automatically converts style_variables keys to kebab-case CSS variables:

**Conversion Examples**:
- \`font_family.headings\` → \`--typography-font-family-headings\`
- \`font_size.page_title\` → \`--typography-font-size-page-title\`
- \`colors.text.primary\` → \`--colors-text-primary\`
- \`spacing.between_sections\` → \`--layout-spacing-between-sections\`

**Usage in CSS**:
\`\`\`css
h1 {
  font-family: var(--typography-font-family-headings);
  color: var(--colors-text-primary);
  margin-bottom: var(--layout-spacing-between-sections);
}
\`\`\`

`;
