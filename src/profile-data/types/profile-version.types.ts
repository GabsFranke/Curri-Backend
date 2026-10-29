import { ProfileItemStatus, CreatorType, SectionType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';

/**
 * Represents a profile item version with all metadata
 */
export interface ProfileItemVersion {
  id: string;
  auth0_user_id: string;
  canonical_id: string;
  section_type: SectionType;
  version: number;
  parent_id: string | null;
  status: ProfileItemStatus;
  created_by: CreatorType;
  created_at: Date;
  user_approved: boolean;
  user_edited: boolean;
  data: JsonValue; // JSON data containing the actual profile item
}

/**
 * Represents a conflict when multiple drafts exist for the same canonical item
 */
export interface ConflictGroup {
  canonical_id: string;
  section_type: SectionType;
  active_version: ProfileItemVersion | null;
  draft_versions: ProfileItemVersion[];
}

/**
 * Response containing both active and draft items
 */
export interface ProfileWithDrafts {
  active: ProfileItemVersion[];
  drafts: ProfileItemVersion[];
}

/**
 * Options for creating a draft version
 */
export interface CreateDraftVersionOptions {
  userId: string;
  sectionType: SectionType;
  data: JsonValue;
  createdBy: CreatorType;
  canonicalId?: string; // Optional: for updating existing items
}

/**
 * Options for promoting a draft to active
 */
export interface PromoteDraftOptions {
  userId: string; // Another user's version reads as missing
  versionId: string;
  userEdited?: boolean; // Whether user edited before promoting
}

/**
 * Options for reverting to a previous version
 */
export interface RevertToVersionOptions {
  userId: string; // Another user's version reads as missing
  canonicalId: string;
  versionId: string;
}

/**
 * Options for resolving a conflict
 */
export interface ResolveConflictOptions {
  userId: string;
  canonicalId: string;
  chosenVersionId: string;
}

/**
 * Single-item section types
 */
export type SingleItemSectionType = 'ABOUT_ME' | 'SKILLS_SUMMARY';

/**
 * Options for updating a single-item section
 */
export interface UpdateSingleItemSectionOptions {
  userId: string;
  sectionType: SingleItemSectionType;
  data: JsonValue;
  createdBy: CreatorType;
}

/**
 * List section types (all sections except single-item sections)
 */
export type ListSectionType =
  | 'EXPERIENCE'
  | 'EDUCATION'
  | 'SKILLS'
  | 'CERTIFICATIONS'
  | 'PROJECTS'
  | 'PUBLICATIONS'
  | 'AWARDS'
  | 'VOLUNTEER_EXPERIENCE';

/**
 * Options for creating a list item
 */
export interface CreateListItemOptions {
  userId: string;
  sectionType: ListSectionType;
  data: JsonValue;
  createdBy: CreatorType;
}

/**
 * Options for updating a list item
 */
export interface UpdateListItemOptions {
  userId: string;
  canonicalId: string;
  data: JsonValue;
  createdBy: CreatorType;
}
