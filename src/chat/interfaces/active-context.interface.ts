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
  /** "line" for a single CV line, "profile" for a profile entry. */
  type?: string | null;
  /** The selected CV line's text, set with type "line". */
  lineText?: string | null;
  /** The profile section of the entry, set with type "profile". */
  section?: string | null;
  /** The profile entry's label, set with type "profile". */
  entry?: string | null;
  /** The profile item's canonical_id, set with type "profile". */
  canonicalId?: string | null;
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
    !context.jobPostUrl &&
    !context.lineText &&
    !context.entry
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
    curr.jobPostUrl !== inc.jobPostUrl ||
    (curr.type ?? null) !== (inc.type ?? null) ||
    (curr.lineText ?? null) !== (inc.lineText ?? null) ||
    (curr.section ?? null) !== (inc.section ?? null) ||
    (curr.entry ?? null) !== (inc.entry ?? null) ||
    (curr.canonicalId ?? null) !== (inc.canonicalId ?? null)
  );
}

/**
 * A single line from the CV the session is already about keeps that
 * session's job fields, so a line edit still knows the target job.
 */
export function carryJobIntoLine(
  previous: ActiveContext | null | undefined,
  incoming: ActiveContext | null | undefined,
): ActiveContext | null | undefined {
  if (
    !incoming ||
    incoming.type !== 'line' ||
    !previous ||
    previous.cvId !== incoming.cvId
  ) {
    return incoming;
  }
  return {
    jobTitle: previous.jobTitle,
    companyName: previous.companyName,
    jobDescription: previous.jobDescription,
    jobPostUrl: previous.jobPostUrl,
    ...incoming,
  };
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
    type: inc.type !== undefined ? inc.type : curr.type,
    lineText: inc.lineText !== undefined ? inc.lineText : curr.lineText,
    section: inc.section !== undefined ? inc.section : curr.section,
    entry: inc.entry !== undefined ? inc.entry : curr.entry,
    canonicalId:
      inc.canonicalId !== undefined ? inc.canonicalId : curr.canonicalId,
  };
}
