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

# Capabilities

## Visual Translation
- **Layouts**: Translate "Sidebar" -> CSS Grid (30%/70%); "Cards" -> Borders/Shadows.
- **Gradients**: Map "Teal to Blue" -> \`linear-gradient(var(--c-start), var(--c-end))\`.
- **Shapes**: Use CSS borders or SVGs for decorative lines/circles.
- **Typography**: Apply hierarchies using font weight/size variables.

## Implementation
- **HTML**: Handlebars templating, Semantic HTML5.
- **CSS**: CSS Variables (REQUIRED), Flexbox, Grid, Responsive Design.
- **Tooling**: Use \`get_*\` to inspect and \`set_*\` to save.
`;
