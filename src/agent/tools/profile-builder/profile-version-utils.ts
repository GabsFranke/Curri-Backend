import { SectionType } from '@prisma/client';

/**
 * Shared utility functions for profile version filtering
 */

export interface ProfileItemVersion {
  canonical_id: string;
  version: number;
  section_type: SectionType;
  status: string;
  created_by: string;
  created_at: Date;
  data: unknown;
}

/**
 * Get the latest draft version for each canonical_id
 * This prevents showing multiple superseded versions of the same item
 *
 * @param drafts - Array of draft profile item versions
 * @returns Array with only the latest draft per canonical_id
 */
export function getLatestDraftPerCanonicalId(
  drafts: ProfileItemVersion[],
): ProfileItemVersion[] {
  const draftMap = new Map<string, ProfileItemVersion>();

  for (const draft of drafts) {
    const existing = draftMap.get(draft.canonical_id);
    if (!existing || draft.version > existing.version) {
      draftMap.set(draft.canonical_id, draft);
    }
  }

  return Array.from(draftMap.values());
}
