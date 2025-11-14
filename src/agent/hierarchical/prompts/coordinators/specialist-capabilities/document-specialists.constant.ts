/**
 * Document Specialists Combined Capabilities
 *
 * Combines all document-related specialist capabilities for the Document Coordinator.
 * Frames these as team capabilities available for orchestration.
 */

import { CV_CONTENT_SPECIALIST_CAPABILITIES } from './cv-content.constant';
import { TEMPLATE_COMPOSITION_SPECIALIST_CAPABILITIES } from './template-composition.constant';
import { CV_REVIEW_SPECIALIST_CAPABILITIES } from './cv-review.constant';
import { DOCUMENT_METADATA_SPECIALIST_CAPABILITIES } from './document-metadata.constant';

export const DOCUMENT_SPECIALISTS_CAPABILITIES = `**Specialist Team Capabilities:**

Through my specialist team, these CV and document capabilities are available:

---

${CV_CONTENT_SPECIALIST_CAPABILITIES}

---

${TEMPLATE_COMPOSITION_SPECIALIST_CAPABILITIES}

---

${CV_REVIEW_SPECIALIST_CAPABILITIES}

---

${DOCUMENT_METADATA_SPECIALIST_CAPABILITIES}

---

**Orchestration Approach:**

I combine these capabilities creatively to deliver exceptional results:
- Analyze job → Generate targeted content → Review quality → Refine based on feedback
- Design template → Generate content → Apply styling → Review final output
- Review CV → Identify improvements → Regenerate weak sections → Validate changes
- Parse job description → Extract keywords → Optimize content → Ensure ATS compatibility

I design the best approach for each specific need, iterating as needed to achieve excellence.
`;
