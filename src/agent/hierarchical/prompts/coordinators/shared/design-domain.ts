/**
 * Design Domain - Shared Domain Knowledge
 *
 * Common knowledge about the design domain, template system, and contracts
 * that is shared across all design domain agents (coordinator and specialists).
 */

import { AVAILABLE_FONTS } from '../../../../../common/config/fonts';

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

All templates MUST include placeholders for these 11 sections (\`{{#> section "name"}}{{/section}}\` in the layout):
- \`about_me\` - Name, target job title and contact details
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
- Array items require proper indexing: \`{{experience.[0].job_title}}\`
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
- Elements that display user data carry \`data-editable\` and a valid \`data-path\` for frontend editing

**Example**:
\`\`\`handlebars
<h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
{{#each experience}}
  <div data-deletable-item>
    <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
  </div>
{{/each}}
\`\`\`

### Contract 3: Deletable Items
**Purpose**: Enable users to delete array items from the frontend

**Requirements**:
- The direct child element of each \`{{#each}}\` loop MUST carry the \`data-deletable-item\` attribute
- Each loop body has exactly ONE root element (the deletable container)
- Auto-fix adds \`data-deletable-item\` to the loop's direct child if it is missing
- Functionality works for all repeating sections

**Example**:
\`\`\`handlebars
{{#each experience}}
  <div class="experience-item" data-deletable-item>
    <!-- item content -->
  </div>
{{/each}}
\`\`\`

### Contract 4: Array Pathing
**Purpose**: Ensure correct data binding for array items and nested structures

**Requirements**:
- Array items use the dot form with the loop index: \`section.{{@index}}.field\` (not the bracket form \`section.[{{@index}}]\`)
- Nested arrays maintain correct paths through all levels
- Data binding works at all nesting levels
- Paths are consistent between data-path attributes and Handlebars expressions

**Example**:
\`\`\`handlebars
{{#each projects}}
  <div data-deletable-item>
    <h3 data-editable data-path="projects.{{@index}}.project_name">{{project_name}}</h3>
    <p data-editable data-path="projects.{{@index}}.description">{{description}}</p>
  </div>
{{/each}}
\`\`\`

## Available Fonts

Templates can ONLY use these font values in style_variables:

${AVAILABLE_FONTS.map((font) => `- ${font.value}`).join('\n')}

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
