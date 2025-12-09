/**
 * TemplateEngineer Specialist - Tool Usage Section
 *
 * Defines how the TemplateEngineer Specialist should use its tools.
 */

/**
 * TemplateEngineer tool usage guidelines
 */
export const TEMPLATE_ENGINEER_TOOL_USAGE = `# Tool Usage

## **Template Inspection Tools**

### get_template_by_id
Get metadata and overview of a template.
- Use first to understand current state
- Returns metadata, style variables structure, template info

### get_top_styles
Get top N recommended style presets (token-efficient).
- Use to browse available style options
- More efficient than list_all_styles

### get_styles_by_names
Get specific style configurations by name.
- Use to see example color palettes or typography settings

## **Template Creation**

### create_template
Create a new template from scratch.
- Requires: name, html_template, style_variables, base_css
- Optional: description, styleIds (array of style IDs to associate)
- Returns the created template with ID
- **Use when DesignDirector requests a new template to be created**

## **HTML/Layout Tools**

### get_html_template
Retrieve the current HTML template.
- Call before making any HTML changes
- Review structure and existing data-paths

### set_html_template
Save updated HTML template.
- Validates contract compliance before saving
- Returns validation errors if contracts violated

## **CSS/Styling Tools**

### get_style_variables
Get current style variable values.
- Includes colors, typography, layout settings
- Organized by category (colors, typography, layout)

### set_style_variables
Update style variables.
- Provide complete updated object
- Changes apply immediately to template rendering

### get_base_css
Get the base CSS stylesheet.
- Contains structural styles, layout rules
- Uses CSS variables for theming

### set_base_css
Update base CSS stylesheet.
- Validates CSS syntax
- Ensure CSS variables are used for colors/fonts

## **route_to**
Use when task is complete.
- \`route_to("__end__")\`: Implementation complete
- \`route_to("wait_for_user")\`: Need user input
`;
