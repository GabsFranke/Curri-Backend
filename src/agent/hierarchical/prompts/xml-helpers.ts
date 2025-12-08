/**
 * XML Helper Functions
 *
 * Utilities for wrapping prompt content in XML tags to create
 * well-structured, parseable system prompts.
 */

import { AgentPromptSections } from './types';

/**
 * Wraps content in an XML tag
 *
 * @param tagName - The name of the XML tag (e.g., 'identity', 'capabilities')
 * @param content - The content to wrap
 * @returns Content wrapped in XML tags
 *
 * @example
 * wrapInTag('identity', 'You are Curri')
 * // Returns: '<identity>\nYou are Curri\n</identity>'
 */
export function wrapInTag(tagName: string, content: string): string {
  return `<${tagName}>\n${content}\n</${tagName}>`;
}

/**
 * Creates a complete prompt section with XML tags and a Markdown header
 *
 * @param tagName - The XML tag name
 * @param title - The Markdown section title
 * @param content - The section content
 * @returns Complete section with XML tags and Markdown formatting
 *
 * @example
 * createSection('identity', 'Identity', 'You are Curri')
 * // Returns:
 * // <identity>
 * // # Identity
 * //
 * // You are Curri
 * // </identity>
 */
export function createSection(
  tagName: string,
  title: string,
  content: string,
): string {
  const sectionContent = `# ${title}\n\n${content}`;
  return wrapInTag(tagName, sectionContent);
}

/**
 * Wraps composed sections in complete XML structure
 *
 * Takes an object containing all section content and wraps each
 * section in appropriate XML tags with Markdown headers.
 *
 * @param sections - Object containing all section content
 * @returns Complete prompt with XML structure
 */
export function wrapInXML(sections: AgentPromptSections): string {
  const sectionOrder: {
    key: keyof AgentPromptSections;
    title: string;
  }[] = [
    { key: 'identity', title: 'Identity' },
    { key: 'capabilities', title: 'Capabilities' },
    { key: 'constraints', title: 'Constraints' },
    { key: 'domain_knowledge', title: 'Domain Knowledge' },
    { key: 'workflow', title: 'Workflow' },
    { key: 'tool_usage', title: 'Tool Usage' },
    { key: 'output_format', title: 'Output Format' },
    { key: 'examples', title: 'Examples' },
  ];

  return sectionOrder
    .map(({ key, title }) => {
      const content = sections[key];
      if (!content || content.trim() === '') {
        return '';
      }
      return createSection(key, title, content);
    })
    .filter((section) => section !== '')
    .join('\n\n');
}
