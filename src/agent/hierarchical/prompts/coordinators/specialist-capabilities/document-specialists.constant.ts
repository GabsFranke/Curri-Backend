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
# YOUR TEAM OF SPECIALISTS
# ═══════════════════════════════════════════════════════════════

You coordinate a team of experts. Each brings specialized capabilities. Leverage them strategically to create exceptional CVs and documents.

---

${CV_CONTENT_SPECIALIST_CAPABILITIES}

---

${TEMPLATE_COMPOSITION_SPECIALIST_CAPABILITIES}

---

${CV_REVIEW_SPECIALIST_CAPABILITIES}

---

${DOCUMENT_METADATA_SPECIALIST_CAPABILITIES}

---

Orchestrate these specialists together. Rarely will a single specialist be enough for exceptional results. Think about the full journey: what needs to happen, in what order, with what quality gates?
`;
