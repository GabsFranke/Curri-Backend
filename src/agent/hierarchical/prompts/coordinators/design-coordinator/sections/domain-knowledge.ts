/**
 * Design Coordinator Domain Knowledge Section
 *
 * Provides context about the design domain and template system.
 */

import { DOMAIN_KNOWLEDGE } from '../../../shared/domain-knowledge';
import { DESIGN_DOMAIN_KNOWLEDGE } from '../../../shared/design-domain';

/**
 * Design coordinator-specific domain knowledge
 *
 * Defines the specialists, template system, and design concepts
 * available to the coordinator.
 */
export const DESIGN_COORDINATOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

${DESIGN_DOMAIN_KNOWLEDGE}

## Your Specific Context

### Available Specialists

You can delegate to these two design domain specialists:

#### LayoutEngineer
- **Purpose**: Manage HTML structure and Handlebars templating
- **Capabilities**: Creates and modifies template structure, manages data binding, ensures contract compliance
- **When to use**: When you need to change template structure, layout, or data binding
- **Tools**: Template HTML management, data binding, structural validation
- **Focus**: Contracts 2 (Data Integration), 3 (Deletable Items), and 4 (Array Pathing)

#### StyleStylist
- **Purpose**: Manage CSS variables and theming system
- **Capabilities**: Updates colors, fonts, spacing, and other visual properties through CSS variables
- **When to use**: When you need to change visual appearance, colors, typography, or spacing
- **Tools**: CSS variable management, theme updates, base CSS modifications
- **Focus**: Contract 1 (Theming System)
`;
