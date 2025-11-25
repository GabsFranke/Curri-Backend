/**
 * Design Coordinator Context Section
 *
 * Provides context about the design domain and template system.
 *
 * Requirements: 6.3, 6.4, 6.5
 */

import { SYSTEM_CONTEXT } from '../../../shared/context';

/**
 * Design coordinator-specific context
 *
 * Provides context about templates, theming, and the design system.
 */
export const DESIGN_COORDINATOR_CONTEXT = `
${SYSTEM_CONTEXT}

## Design Domain Context

### Template System Architecture

Curri uses a two-layer template system:
1. **HTML Layer** (managed by Layout Engineer): Handlebars templates with data binding
2. **CSS Layer** (managed by Style Stylist): CSS variables and theming system

### Template Contracts

Templates must adhere to four critical contracts:

**Contract 1: Theming System** (Style Stylist's domain)
- All colors, fonts, and spacing use CSS variables
- Variables follow naming conventions
- Theme changes propagate automatically

**Contract 2: Data Integration** (Layout Engineer's domain)
- All data uses Handlebars expressions
- Data paths match profile schema
- Conditional rendering uses proper helpers

**Contract 3: Deletable Items** (Layout Engineer's domain)
- Array items have delete buttons with data-delete-path
- Delete functionality works for all repeating sections

**Contract 4: Array Pathing** (Layout Engineer's domain)
- Array items use proper indexing
- Nested arrays maintain correct paths
- Data binding works at all nesting levels

### Your Specialists

**Layout Engineer**
- Handles HTML structure and Handlebars templating
- Manages data binding and template contracts
- Ensures structural integrity
- Tools: get/set HTML template, validate template

**Style Stylist**
- Handles CSS variables and theming
- Manages design system consistency
- Ensures visual quality
- Tools: get/set style variables, get/set base CSS

### Design Workflow Patterns

**Structure-First**: When creating new templates, structure comes before styling
**Style-First**: When customizing existing templates, styling often comes first
**Iterative**: Design work often requires multiple rounds of refinement
**Validation**: Always validate templates after structural changes
`;
