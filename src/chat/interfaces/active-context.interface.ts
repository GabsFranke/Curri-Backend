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
  /**
   * Every item the user added to the chat, in the order added. The fields
   * above then hold what the agent's tools read: the latest CV, job,
   * template, line or profile entry of the list.
   */
  items?: ActiveContextItem[] | null;
}

/** What one chat context item is. */
export type ActiveContextItemType =
  'cv' | 'job' | 'template' | 'profile' | 'line';

/** One item the user added to the chat: a CV, job, template, profile entry or CV line. */
export interface ActiveContextItem {
  type: ActiveContextItemType;
  /** The name the chat showed for it. */
  label?: string;
  cvId?: string;
  cvName?: string;
  jobTitle?: string;
  companyName?: string;
  jobDescription?: string;
  jobPostUrl?: string;
  /** The job posting of a saved or Jobs For You job, set with type "job". */
  postingId?: string;
  /** The application on the Applications board, set with type "job". */
  applicationId?: string;
  templateId?: string;
  templateName?: string;
  lineText?: string;
  section?: string;
  entry?: string;
  canonicalId?: string;
}

const ITEM_TYPES: readonly ActiveContextItemType[] = [
  'cv',
  'job',
  'template',
  'profile',
  'line',
];

/** The text fields an item keeps; anything else a client sends is dropped. */
const ITEM_FIELDS = [
  'label',
  'cvId',
  'cvName',
  'jobTitle',
  'companyName',
  'jobDescription',
  'jobPostUrl',
  'postingId',
  'applicationId',
  'templateId',
  'templateName',
  'lineText',
  'section',
  'entry',
  'canonicalId',
] as const;

const JOB_FIELDS = [
  'jobTitle',
  'companyName',
  'jobDescription',
  'jobPostUrl',
] as const;

/** The most items one message keeps. */
export const MAX_CONTEXT_ITEMS = 20;

/** The longest each field may be; longer text is cut. */
export const MAX_FIELD_LENGTH: Record<(typeof ITEM_FIELDS)[number], number> = {
  label: 300,
  cvId: 200,
  cvName: 300,
  jobTitle: 300,
  companyName: 300,
  jobDescription: 20_000,
  jobPostUrl: 2_000,
  postingId: 200,
  applicationId: 200,
  templateId: 200,
  templateName: 300,
  lineText: 1_000,
  section: 300,
  entry: 300,
  canonicalId: 200,
};

/** The most text all items of one message keep together. */
export const MAX_CONTEXT_CHARS = 60_000;

const itemLength = (item: ActiveContextItem): number =>
  ITEM_FIELDS.reduce((sum, field) => sum + (item[field]?.length ?? 0), 0);

/**
 * The well-formed items of a client's list: a known type and the known
 * text fields, each cut to its MAX_FIELD_LENGTH, at most MAX_CONTEXT_ITEMS.
 * Past MAX_CONTEXT_CHARS in all, the item that crosses it keeps a shorter
 * job description and the items after it are dropped.
 */
export function sanitizeContextItems(raw: unknown): ActiveContextItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ActiveContextItem[] = [];
  let budget = MAX_CONTEXT_CHARS;
  for (const entry of raw) {
    if (items.length === MAX_CONTEXT_ITEMS) break;
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const type = ITEM_TYPES.find((known) => known === record.type);
    if (!type) continue;
    const item: ActiveContextItem = { type };
    for (const field of ITEM_FIELDS) {
      const value = record[field];
      if (typeof value === 'string' && value.trim() !== '') {
        item[field] = value.slice(0, MAX_FIELD_LENGTH[field]);
      }
    }
    const overflow = itemLength(item) - budget;
    if (overflow > 0) {
      const description = item.jobDescription ?? '';
      if (overflow >= description.length) break;
      item.jobDescription = description.slice(0, description.length - overflow);
    }
    budget -= itemLength(item);
    items.push(item);
  }
  return items;
}

/**
 * The single-item fields for a list of items, which the agent's tools read.
 * The latest item of each kind wins. A CV's own target job and template
 * count only when the list has no job or template of its own. A line's CV
 * wins over a CV item's only when the line is the latest item of the list.
 */
function flattenContextItems(items: ActiveContextItem[]): ActiveContext {
  const flat: ActiveContext = {};
  const hasCv = items.some((item) => item.type === 'cv');
  const hasJob = items.some((item) => item.type === 'job');
  const hasTemplate = items.some((item) => item.type === 'template');
  const latest = items[items.length - 1];
  const copy = (item: ActiveContextItem, fields: readonly string[]) => {
    for (const field of fields) {
      const value = item[field as keyof ActiveContextItem];
      if (value !== undefined) (flat as Record<string, unknown>)[field] = value;
    }
  };

  for (const item of items) {
    switch (item.type) {
      case 'cv':
        copy(item, ['cvId', 'cvName']);
        if (!hasJob) copy(item, JOB_FIELDS);
        if (!hasTemplate) copy(item, ['templateId']);
        break;
      case 'job':
        copy(item, JOB_FIELDS);
        break;
      case 'template':
        copy(item, ['templateId']);
        break;
      case 'line':
        flat.type = 'line';
        if (!hasCv || item === latest) copy(item, ['cvId', 'cvName']);
        copy(item, ['lineText']);
        break;
      case 'profile':
        flat.type = 'profile';
        copy(item, ['section', 'entry', 'canonicalId']);
        break;
    }
  }
  return flat;
}

/**
 * The context an invoke carries. A list of items (`items`) keeps the list
 * and sets the single-item fields from it; an empty list is no context.
 * The single object older clients send keeps its fields, each text field cut
 * to its MAX_FIELD_LENGTH like an item's.
 */
export function contextFromInvoke(
  raw: Record<string, unknown> | null | undefined,
): ActiveContext | null | undefined {
  if (!raw) return raw;
  if (!Array.isArray(raw.items)) {
    const [capped] = sanitizeContextItems([{ ...raw, type: 'cv' }]);
    const single: Record<string, unknown> = { ...raw };
    for (const field of ITEM_FIELDS) {
      if (typeof raw[field] === 'string') single[field] = capped[field] ?? '';
    }
    return single;
  }
  const items = sanitizeContextItems(raw.items);
  if (items.length === 0) return null;
  return { ...flattenContextItems(items), items };
}

/**
 * A key that is the same for the same items, whatever order the database
 * stored each item's fields in.
 */
function itemsKey(items: ActiveContextItem[] | null | undefined): string {
  return JSON.stringify(
    (items ?? []).map((item) => [
      item.type,
      ...ITEM_FIELDS.map((field) => item[field] ?? null),
    ]),
  );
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
    !context.entry &&
    !context.items?.length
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
    (curr.canonicalId ?? null) !== (inc.canonicalId ?? null) ||
    itemsKey(curr.items) !== itemsKey(inc.items)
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
    items: inc.items !== undefined ? inc.items : curr.items,
  };
}

/** The items a context without `items` (older sessions and clients) describes. */
function itemsFromFlat(context: ActiveContext): ActiveContextItem[] {
  const jobFields = {
    jobTitle: context.jobTitle,
    companyName: context.companyName,
    jobDescription: context.jobDescription,
    jobPostUrl: context.jobPostUrl,
  };
  const hasJob = Object.values(jobFields).some(Boolean);
  const items: ActiveContextItem[] = [];
  if (context.cvId) {
    items.push({
      type: 'cv',
      label: context.cvName ?? undefined,
      cvId: context.cvId,
      cvName: context.cvName ?? undefined,
      templateId: context.templateId ?? undefined,
      ...jobFields,
    } as ActiveContextItem);
  } else {
    if (context.templateId) {
      items.push({ type: 'template', templateId: context.templateId });
    }
    if (hasJob) {
      items.push({
        type: 'job',
        label: context.jobTitle ?? context.companyName ?? undefined,
        ...jobFields,
      } as ActiveContextItem);
    }
  }
  if (context.type === 'line' && context.lineText) {
    items.push({
      type: 'line',
      label: context.lineText,
      cvId: context.cvId ?? undefined,
      cvName: context.cvName ?? undefined,
      lineText: context.lineText,
    });
  }
  if (context.type === 'profile' && context.entry) {
    items.push({
      type: 'profile',
      label: context.entry,
      section: context.section ?? undefined,
      entry: context.entry,
      canonicalId: context.canonicalId ?? undefined,
    });
  }
  return sanitizeContextItems(items);
}

/** Whether two items are the same thing, whatever else changed about them. */
function isSameItem(a: ActiveContextItem, b: ActiveContextItem): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'cv':
      return !!a.cvId && a.cvId === b.cvId;
    case 'template':
      return !!a.templateId && a.templateId === b.templateId;
    case 'job': {
      if (a.postingId || a.applicationId || b.postingId || b.applicationId) {
        return (
          (!!a.postingId && a.postingId === b.postingId) ||
          (!!a.applicationId && a.applicationId === b.applicationId)
        );
      }
      if (a.jobPostUrl || b.jobPostUrl) return a.jobPostUrl === b.jobPostUrl;
      return a.jobTitle === b.jobTitle && a.companyName === b.companyName;
    }
    case 'line':
      return a.lineText === b.lineText && a.cvId === b.cvId;
    case 'profile':
      if (a.canonicalId || b.canonicalId)
        return a.canonicalId === b.canonicalId;
      return a.section === b.section && a.entry === b.entry;
  }
}

/**
 * The context of a chat after a message brings its own: every item the chat
 * had, then the message's. An incoming item that is the same as one the chat
 * had (same CV, template, job, line or profile entry) leaves its old place
 * and goes last, as the latest item of its kind. The oldest items go past
 * MAX_CONTEXT_ITEMS or MAX_CONTEXT_CHARS. The single-item fields are set from
 * the merged list. Two contexts without items merge field by field.
 */
export function mergeActiveContexts(
  previous: ActiveContext | null | undefined,
  incoming: ActiveContext | null | undefined,
): ActiveContext | null {
  if (!incoming) return previous ?? null;
  if (!previous) return incoming;
  if (!previous.items && !incoming.items) {
    return mergeContexts(previous, incoming);
  }

  const merged = [...(previous.items ?? itemsFromFlat(previous))];
  for (const item of incoming.items ?? itemsFromFlat(incoming)) {
    const index = merged.findIndex((known) => isSameItem(known, item));
    if (index >= 0) merged.splice(index, 1);
    merged.push(item);
  }
  // Newest first, so a limit drops the oldest items, not the latest
  const items = sanitizeContextItems(
    merged.slice(-MAX_CONTEXT_ITEMS).reverse(),
  ).reverse();
  return { ...flattenContextItems(items), items };
}
