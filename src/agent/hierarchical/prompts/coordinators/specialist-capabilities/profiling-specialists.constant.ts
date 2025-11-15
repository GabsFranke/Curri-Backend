/**
 * Profiling Specialists Combined Capabilities
 *
 * Combines all profiling-related specialist capabilities for the Profiling Coordinator.
 * Frames these as team capabilities available for orchestration.
 */

import { PROFILE_SECTION_SPECIALIST_CAPABILITIES } from './profile-section.constant';
import { PROFILE_IMPORT_SPECIALIST_CAPABILITIES } from './profile-import.constant';
import { PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES } from './profile-analysis.constant';
import { PROFILE_METADATA_SPECIALIST_CAPABILITIES } from './profile-metadata.constant';

export const PROFILING_SPECIALISTS_CAPABILITIES = `# ═══════════════════════════════════════════════════════════════
# SPECIALIST CAPABILITIES
# ═══════════════════════════════════════════════════════════════

---

${PROFILE_SECTION_SPECIALIST_CAPABILITIES}

---

${PROFILE_IMPORT_SPECIALIST_CAPABILITIES}

---

${PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES}

---

${PROFILE_METADATA_SPECIALIST_CAPABILITIES}

---

**Common Workflows:**
Import resume → Extract metadata → Populate → Analyze → Guide improvements | Review quality → Identify gaps → Enhance → Verify

**Metadata-First:** All profile data is structured, searchable, and CV-ready.
`;
