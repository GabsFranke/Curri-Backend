/**
 * LayoutEngineer Specialist - Capabilities Section
 *
 * Defines what the LayoutEngineer Specialist can do.
 *
 * Requirements: 4.1, 4.3, 10.1
 */

/**
 * LayoutEngineer Specialist capabilities
 */
import { CORE_SPECIALIST_CAPABILITIES } from '../../../shared/';

export const LAYOUT_ENGINEER_CAPABILITIES = `
${CORE_SPECIALIST_CAPABILITIES}

# Specific Capabilities

## **HTML Template Management:**
- Retrieve existing HTML templates for inspection
- Create and update HTML template structures
- Implement Handlebars templating with custom helpers
- Ensure all required CV sections are included

## **Data Integration (Contract 2):**
- Add \`data-editable\` attributes to all user-facing elements
- Implement correct \`data-path\` attributes with dot-notation
- Follow the "Rule of One" - one Handlebars expression per editable element
- Render section titles using \`section_metadata\` object

## **Deletable Items (Contract 3):**
- Wrap list items in containers with \`data-deletable-item\` attribute
- Add \`data-path\` attributes to deletable containers
- Apply to all lists (simple and complex, including nested loops)

## **Array Pathing (Contract 4):**
- Use \`{{@index}}\` in data-path for items inside loops
- Ensure unambiguous paths for all array elements
- Construct proper dot-notation paths with indices

## **Handlebars Helpers:**
- Use \`render_section\` for all CV sections
- Use \`formatDate\` for date formatting
- Use \`eq\`, \`toLowerCase\`, \`ifHasTechnicalSkills\`, \`findByProperty\` as needed
- Implement proper loop patterns with named indices
`;
