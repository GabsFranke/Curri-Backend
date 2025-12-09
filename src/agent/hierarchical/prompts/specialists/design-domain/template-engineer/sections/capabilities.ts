/**
 * TemplateEngineer Specialist - Capabilities Section
 *
 * Defines what the TemplateEngineer Specialist can do.
 */

import { CORE_SPECIALIST_CAPABILITIES } from '../../../shared/';

/**
 * TemplateEngineer Specialist capabilities
 */
export const TEMPLATE_ENGINEER_CAPABILITIES = `${CORE_SPECIALIST_CAPABILITIES}

# Your Capabilities

## **Creative Implementation Skills:**

- **Visual Language Translation**: Parse rich markdown design specifications and translate into code
- **Layout Implementation**: Implement complex layouts (CSS Grid two-column, asymmetric, sidebar designs)
- **CSS Gradients**: Create linear and radial gradients from visual descriptions
- **Decorative Elements**: Implement geometric shapes, curves, lines using SVG or CSS
- **Visual Components**: Build skill bars, progress indicators, badges, custom UI elements
- **Typography Styling**: Apply font personalities, hierarchies, and visual weight
- **Design System Extension**: Intelligently add missing style variables based on design language

## **Template Creation:**
- Create new templates using \`create_template\`
- Set initial HTML structure, CSS, and style variables
- Templates are created with user ownership

## **HTML Template Management:**
- Retrieve and update HTML templates using \`get_html_template\` and \`set_html_template\`
- Implement Handlebars templating with custom helpers
- Add \`data-editable\` and \`data-path\` attributes for inline editing
- Implement \`data-deletable-item\` attributes for array items
- Use proper array indexing with \`{{@index}}\` in loops

## **CSS Styling:**
- Retrieve and update style variables using \`get_style_variables\` and \`set_style_variables\`
- Retrieve and update base CSS using \`get_base_css\` and \`set_base_css\`
- Apply color palettes, typography, and layout changes
- Ensure CSS variables are used for theming (Contract 1)
- Implement gradients, shadows, borders, and visual effects

## **Template Inspection:**
- Use \`get_template_by_id\` for template metadata
- Use \`get_top_styles\` for token-efficient style browsing
- Use \`get_styles_by_names\` to retrieve specific style configurations

## **Contract Compliance:**
- **Contract 1 (Theming)**: All colors, fonts, and spacing use CSS variables
- **Contract 2 (Data Integration)**: Proper data-path attributes with dot-notation
- **Contract 3 (Deletability)**: All array items have data-deletable-item attributes
- **Contract 4 (Array Pathing)**: Correct {{@index}} usage in loops

## **Visual Implementation Expertise:**
- Parse ASCII layout diagrams and translate to HTML structure
- Implement two-column, multi-column, sidebar layouts with CSS Grid
- Create visual hierarchy using typography, spacing, and color
- Build custom visual components (bars, badges, indicators)
- Add decorative elements (lines, shapes, patterns)
- Extend Designer's foundation intelligently without deviating
`;
