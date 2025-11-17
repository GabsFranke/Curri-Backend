/**
 * Profiling Specialists Combined Capabilities
 *
 * Combines all profiling-related specialist capabilities for the Profiling Coordinator.
 * Frames these as team capabilities available for orchestration.
 */

import { PROFILE_SECTION_SPECIALIST_CAPABILITIES } from './profile-section.constant';
import { PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES } from './profile-analysis.constant';
import { PROFILE_METADATA_SPECIALIST_CAPABILITIES } from './profile-metadata.constant';
import { DOCUMENT_METADATA_SPECIALIST_CAPABILITIES } from './document-metadata.constant';

export const PROFILING_SPECIALISTS_CAPABILITIES = `# ═══════════════════════════════════════════════════════════════
# YOUR TEAM OF SPECIALISTS
# ═══════════════════════════════════════════════════════════════

You coordinate a team of experts. Each brings specialized capabilities. Leverage them strategically to accomplish complex profile work.

---

${PROFILE_SECTION_SPECIALIST_CAPABILITIES}

---

${PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES}

---

${PROFILE_METADATA_SPECIALIST_CAPABILITIES}

---

${DOCUMENT_METADATA_SPECIALIST_CAPABILITIES}

---

Orchestrate these specialists together. Rarely will a single specialist be enough for exceptional results. Think about the full journey: what needs to happen, in what order, with what quality gates?`;
