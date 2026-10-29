/**
 * Build a human-readable context description for system messages
 * @param context - The context object containing CV, job, and template information
 * @returns A formatted string describing the context
 */
export function buildContextDescription(
  context: Record<string, unknown>,
): string {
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
