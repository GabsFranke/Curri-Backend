import { createMiddleware } from 'langchain';
import { buildContextDescription } from '../../utils/context-description.util';

const CONTEXT_KEYS = [
  'cvId',
  'cvName',
  'templateId',
  'jobTitle',
  'companyName',
  'jobDescription',
  'jobPostUrl',
  'items',
] as const;

/**
 * Appends the working context of the run (the CV, template and job the user
 * is on) to the system message on every model call. Left out when the
 * context holds none of it.
 */
export function createContextPromptMiddleware() {
  return createMiddleware({
    name: 'ContextPromptMiddleware',
    wrapModelCall: (request, handler) => {
      const context = (request.runtime.context ?? {}) as Record<
        string,
        unknown
      >;
      const working: Record<string, unknown> = {};
      for (const key of CONTEXT_KEYS) {
        const value = context[key];
        if (Array.isArray(value) ? value.length > 0 : !!value) {
          working[key] = value;
        }
      }
      if (Object.keys(working).length === 0) {
        return handler(request);
      }
      return handler({
        ...request,
        systemMessage: request.systemMessage.concat(
          `\n\n[WORKING CONTEXT]\n${buildContextDescription(working)}`,
        ),
      });
    },
  });
}
