/**
 * Active Context Interface
 *
 * Represents the current working context for a chat session.
 * This context is used by agents for system prompts and by tools
 * to access current CV/template IDs.
 */
export interface ActiveContext {
  cvId?: string | null;
  cvName?: string | null;
  templateId?: string | null;
  jobTitle?: string | null;
  companyName?: string | null;
  jobDescription?: string | null;
  jobPostUrl?: string | null;
}

/**
 * Check if active context is empty (no fields set)
 */
export function isActiveContextEmpty(
  context: ActiveContext | null | undefined,
): boolean {
  if (!context) return true;
  return (
    !context.cvId &&
    !context.templateId &&
    !context.jobTitle &&
    !context.companyName &&
    !context.jobDescription &&
    !context.jobPostUrl
  );
}

/**
 * Compare two contexts to detect changes
 * Returns true if contexts are different
 */
export function hasContextChanged(
  current: ActiveContext | null | undefined,
  incoming: ActiveContext | null | undefined,
): boolean {
  // If both are empty, no change
  if (isActiveContextEmpty(current) && isActiveContextEmpty(incoming)) {
    return false;
  }

  // If one is empty and other isn't, it's a change
  if (isActiveContextEmpty(current) !== isActiveContextEmpty(incoming)) {
    return true;
  }

  // Compare individual fields
  const curr = current || {};
  const inc = incoming || {};

  return (
    curr.cvId !== inc.cvId ||
    curr.templateId !== inc.templateId ||
    curr.jobTitle !== inc.jobTitle ||
    curr.companyName !== inc.companyName ||
    // Normalize whitespace for description comparison
    curr.jobDescription?.trim() !== inc.jobDescription?.trim() ||
    curr.jobPostUrl !== inc.jobPostUrl
  );
}

/**
 * Merge contexts, with incoming values taking precedence
 * Useful when updating only specific fields
 */
export function mergeContexts(
  current: ActiveContext | null | undefined,
  incoming: Partial<ActiveContext> | null | undefined,
): ActiveContext {
  const curr = current || {};
  const inc = incoming || {};

  return {
    cvId: inc.cvId !== undefined ? inc.cvId : curr.cvId,
    templateId: inc.templateId !== undefined ? inc.templateId : curr.templateId,
    jobTitle: inc.jobTitle !== undefined ? inc.jobTitle : curr.jobTitle,
    companyName:
      inc.companyName !== undefined ? inc.companyName : curr.companyName,
    jobDescription:
      inc.jobDescription !== undefined
        ? inc.jobDescription
        : curr.jobDescription,
    jobPostUrl: inc.jobPostUrl !== undefined ? inc.jobPostUrl : curr.jobPostUrl,
  };
}
