/**
 * DesignDirector Specialist - Domain Knowledge Section
 *
 * Imports shared design domain knowledge, specialist CV fundamentals, and creative principles.
 */

import { DESIGN_DOMAIN_KNOWLEDGE } from '../../../../coordinators/shared/design-domain';
import { CV_DESIGN_FUNDAMENTALS } from '../../../../coordinators/shared/design-domain-specialist';
import { DESIGN_DIRECTOR_CREATIVE_PRINCIPLES } from './creative-principles';

/**
 * DesignDirector domain knowledge
 * Combines technical system knowledge, CV design fundamentals, and creative design principles
 */
export const DESIGN_DIRECTOR_CONTEXT = `${DESIGN_DOMAIN_KNOWLEDGE}

---

${CV_DESIGN_FUNDAMENTALS}

---

${DESIGN_DIRECTOR_CREATIVE_PRINCIPLES}`;
