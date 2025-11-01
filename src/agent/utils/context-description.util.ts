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

  if (context.jobTitle && typeof context.jobTitle === 'string') {
    contextDescription.push(`Job Title: ${context.jobTitle}`);
  }

  if (context.companyName && typeof context.companyName === 'string') {
    contextDescription.push(`Company: ${context.companyName}`);
  }

  if (context.jobDescription && typeof context.jobDescription === 'string') {
    const truncatedDesc =
      context.jobDescription.length > 200
        ? context.jobDescription.substring(0, 200) + '...'
        : context.jobDescription;
    contextDescription.push(`Job Description: ${truncatedDesc}`);
  }

  if (context.jobPostUrl && typeof context.jobPostUrl === 'string') {
    contextDescription.push(`Job Post URL: ${context.jobPostUrl}`);
  }

  return contextDescription.length > 0
    ? contextDescription.join('\n')
    : 'No context provided';
}
