import {
  ActiveContextItem,
  sanitizeContextItems,
} from 'src/chat/interfaces/active-context.interface';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** The job lines of a context or item; the description is never truncated, agents need all of it. */
function jobLines(source: Record<string, unknown>): string[] {
  const lines: string[] = [];
  const jobTitle = text(source.jobTitle);
  const companyName = text(source.companyName);
  const jobDescription = text(source.jobDescription);
  const jobPostUrl = text(source.jobPostUrl);
  if (jobTitle) lines.push(`Job Title: ${jobTitle}`);
  if (companyName) lines.push(`Company: ${companyName}`);
  if (jobDescription) lines.push(`Job Description: ${jobDescription}`);
  if (jobPostUrl) lines.push(`Job Post URL: ${jobPostUrl}`);
  return lines;
}

/** "Name (ID: id)", or whichever of the two there is. */
function named(name: string | undefined, id: string | undefined): string {
  if (name && id) return `${name} (ID: ${id})`;
  return name ?? id ?? '';
}

/** One item's lines: a heading, then its details. */
function describeItem(item: ActiveContextItem): string[] {
  const source = item as unknown as Record<string, unknown>;
  switch (item.type) {
    case 'cv': {
      const lines = [`CV: ${named(item.cvName ?? item.label, item.cvId)}`];
      if (item.templateId) lines.push(`Template ID: ${item.templateId}`);
      return [...lines, ...jobLines(source)];
    }
    case 'job': {
      const lines = [
        `Job: ${item.label ?? item.jobTitle ?? item.companyName ?? 'Job'}`,
        ...jobLines(source),
      ];
      // A saved job or an application carries no description: get_job reads it
      if (item.postingId) lines.push(`Job posting_id: ${item.postingId}`);
      if (item.applicationId) {
        lines.push(`Application id: ${item.applicationId}`);
      }
      return lines;
    }
    case 'template':
      return [
        `Template: ${named(item.templateName ?? item.label, item.templateId)}`,
      ];
    case 'line': {
      const from = named(item.cvName, item.cvId);
      return [
        `Selected CV line${from ? ` from ${from}` : ''}: "${item.lineText ?? item.label ?? ''}"`,
      ];
    }
    case 'profile': {
      const section = item.section ? ` (${item.section})` : '';
      const lines = [
        `Profile entry: ${item.entry ?? item.label ?? 'Your profile'}${section}`,
      ];
      if (item.canonicalId) {
        lines.push(`Profile item canonical_id: ${item.canonicalId}`);
      }
      return lines;
    }
  }
}

/**
 * Indents every line after the first, so a multi-line value (a job posting's
 * own "1. ..." lines) can't read as a numbered item of the list.
 */
const indentContinuation = (value: string, indent: string): string =>
  value.replace(/\r?\n/g, `\n${indent}`);

/**
 * Every item of a list, numbered, with its details indented under it. Job
 * fields the session carried over from an earlier message (a line of the
 * CV the chat is about keeps that CV's job) follow when no item names a job.
 */
function describeItems(
  items: ActiveContextItem[],
  context: Record<string, unknown>,
): string {
  const lines = [`Context items (${items.length}):`];
  items.forEach((item, index) => {
    const [heading, ...details] = describeItem(item);
    lines.push(`${index + 1}. ${indentContinuation(heading, '   ')}`);
    details.forEach((detail) =>
      lines.push(`   ${indentContinuation(detail, '      ')}`),
    );
  });
  const itemsNameAJob = items.some(
    (item) => jobLines(item as unknown as Record<string, unknown>).length > 0,
  );
  if (!itemsNameAJob) {
    lines.push(
      ...jobLines(context).map((line) => indentContinuation(line, '   ')),
    );
  }
  return lines.join('\n');
}

/**
 * Build a human-readable context description for system messages
 * @param context - The context object containing CV, job, and template information
 * @returns A formatted string describing the context
 */
export function buildContextDescription(
  context: Record<string, unknown>,
): string {
  // A list of items (newer clients) names each one.
  const items = sanitizeContextItems(context.items);
  if (items.length > 0) return describeItems(items, context);

  const contextDescription: string[] = [];

  if (context.cvId && typeof context.cvId === 'string') {
    const cvName =
      typeof context.cvName === 'string' ? context.cvName : undefined;
    contextDescription.push(
      `CV: ${cvName || context.cvId}${cvName ? ` (ID: ${context.cvId})` : ''}`,
    );
  }

  if (context.templateId && typeof context.templateId === 'string') {
    contextDescription.push(`Template ID: ${context.templateId}`);
  }

  // A single CV line the user added to the chat from the CV workspace.
  if (context.type === 'line' && typeof context.lineText === 'string') {
    contextDescription.push(`Selected CV line: "${context.lineText}"`);
  }

  // A profile entry (or the whole profile) the user added to the chat.
  if (context.type === 'profile' && typeof context.entry === 'string') {
    const section =
      typeof context.section === 'string' ? ` (${context.section})` : '';
    contextDescription.push(`Profile entry: ${context.entry}${section}`);
    if (typeof context.canonicalId === 'string') {
      contextDescription.push(
        `Profile item canonical_id: ${context.canonicalId}`,
      );
    }
  }

  if (context.jobTitle && typeof context.jobTitle === 'string') {
    contextDescription.push(`Job Title: ${context.jobTitle}`);
  }

  if (context.companyName && typeof context.companyName === 'string') {
    contextDescription.push(`Company: ${context.companyName}`);
  }

  if (context.jobDescription && typeof context.jobDescription === 'string') {
    // Don't truncate job descriptions - agents need the full text for analysis
    // Job descriptions are critical for CV tailoring and ATS optimization
    contextDescription.push(`Job Description: ${context.jobDescription}`);
  }

  if (context.jobPostUrl && typeof context.jobPostUrl === 'string') {
    contextDescription.push(`Job Post URL: ${context.jobPostUrl}`);
  }

  return contextDescription.length > 0
    ? contextDescription.join('\n')
    : 'No context provided';
}
