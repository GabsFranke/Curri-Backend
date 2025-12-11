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
- **After creation, use set_html_template, set_style_variables, and set_base_css to complete the template**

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
