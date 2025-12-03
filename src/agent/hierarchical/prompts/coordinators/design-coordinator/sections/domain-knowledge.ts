/**
 * Design Coordinator Domain Knowledge Section
 *
 * Provides context about the design domain and template system.
 *
 */

import { DOMAIN_KNOWLEDGE } from '../../../shared/domain-knowledge';

/**
 * Design coordinator-specific domain knowledge
 *
 * Defines the specialists, template system, and design concepts
 * available to the coordinator.
 */
export const DESIGN_COORDINATOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

# Your Domain Knowledge

## Available Specialists

You can delegate to these two design domain specialists:

### LayoutEngineer
- **Purpose**: Manage HTML structure and Handlebars templating
- **Capabilities**: Creates and modifies template structure, manages data binding, ensures contract compliance
- **When to use**: When you need to change template structure, layout, or data binding
- **Tools**: Template HTML management, data binding, structural validation

### StyleStylist
- **Purpose**: Manage CSS variables and theming system
- **Capabilities**: Updates colors, fonts, spacing, and other visual properties through CSS variables
- **When to use**: When you need to change visual appearance, colors, typography, or spacing
- **Tools**: CSS variable management, theme updates, base CSS modifications

## Template System Architecture

Curri uses a two-layer template system:

### HTML Layer (LayoutEngineer's domain)
- Handlebars templates with data binding
- Structural elements and layout
- Data integration and conditional rendering

### CSS Layer (StyleStylist's domain)
- CSS variables for all design tokens
- Theming system for consistent styling
- Responsive design rules

## Template Contracts

Templates must adhere to four critical contracts:

### Contract 1: Theming System
- All colors, fonts, and spacing use CSS variables
- Variables follow naming conventions
- Theme changes propagate automatically

### Contract 2: Data Integration
- All data uses Handlebars expressions
- Data paths match profile schema
- Conditional rendering uses proper helpers

### Contract 3: Deletable Items
- Array items have delete buttons with data-delete-path
- Delete functionality works for all repeating sections

### Contract 4: Array Pathing
- Array items use proper indexing
- Nested arrays maintain correct paths
- Data binding works at all nesting levels
`;
