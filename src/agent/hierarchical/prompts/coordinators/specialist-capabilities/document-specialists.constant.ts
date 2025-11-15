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

export const DOCUMENT_SPECIALISTS_CAPABILITIES = `# ═══════════════════════════════════════════════════════════════
# SPECIALIST CAPABILITIES
# ═══════════════════════════════════════════════════════════════

---

${CV_CONTENT_SPECIALIST_CAPABILITIES}

---

${TEMPLATE_COMPOSITION_SPECIALIST_CAPABILITIES}

---

${CV_REVIEW_SPECIALIST_CAPABILITIES}

---

${DOCUMENT_METADATA_SPECIALIST_CAPABILITIES}

---

**Common Workflows:**
Analyze job → Generate content → Review → Refine | Design template → Apply styling → Review | Parse job → Extract keywords → Optimize
`;
