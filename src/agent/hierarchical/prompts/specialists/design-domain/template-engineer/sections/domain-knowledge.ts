/**
 * TemplateEngineer Specialist - Domain Knowledge Section
 *
 * Imports shared design domain knowledge and adds validation-specific knowledge.
 */

import { DESIGN_DOMAIN_KNOWLEDGE } from '../../../../shared/design-domain';
import { TEMPLATE_ENGINEER_VALIDATION_KNOWLEDGE } from './validation-knowledge';

/**
 * TemplateEngineer domain knowledge combines shared design knowledge
 * with validation-specific details critical for passing template validations
 */
export const TEMPLATE_ENGINEER_CONTEXT = `${DESIGN_DOMAIN_KNOWLEDGE}

${TEMPLATE_ENGINEER_VALIDATION_KNOWLEDGE}`;
