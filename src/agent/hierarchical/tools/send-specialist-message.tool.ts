import { DynamicStructuredTool } from '@langchain/core/tools';
import { z, ZodSchema } from 'zod';

/**
 * Message structure for specialist-to-specialist communication
 */
export interface SpecialistMessage {
  id: string;
  from: string;
  to: string;
  type: string;
  data: Record<string, unknown>;
  created_at: number;
}

/**
 * Context metadata for UI rendering
 */
export interface ContextMetadata {
  type: 'context_gathering';
  agent: string;
  category: string;
  item_label: string;
  item_id: string;
  raw_data: Record<string, unknown>;
}

/**
 * Generate category label based on message type
 */
function getCategoryLabel(messageType: string): string {
  const categoryMap: Record<string, string> = {
    extracted_facts: 'Facts',
    tailored_profile_data: 'Profile Enhancement',
    gathered_information: 'Information',
    job_analysis: 'Job Analysis',
    tailored_content: 'Tailored Content',
    design_specification: 'Design',
  };

  return categoryMap[messageType] || 'Data';
}

/**
 * Format section type for display
 * "about_me" -> "About Me"
 */
function formatSectionType(sectionType: string): string {
  return sectionType
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Format generic item label from snake_case
 * "extracted_facts" -> "Extracted Facts"
 */
function formatItemLabel(label: string): string {
  return label
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Generate item label from message type and data payload
 */
function generateItemLabel(
  messageType: string,
  data: Record<string, unknown>,
): string {
  // Generate data-driven labels for better context display

  switch (messageType) {
    case 'design_specification':
      return 'Design specification';

    case 'extracted_facts':
      return data.section_type && typeof data.section_type === 'string'
        ? `${formatSectionType(data.section_type)} facts`
        : 'Extracted facts';

    case 'job_analysis':
      return data.job_title && typeof data.job_title === 'string'
        ? `Analysis: ${data.job_title}`
        : 'Job analysis';

    case 'tailored_content':
      return data.target_role && typeof data.target_role === 'string'
        ? `Content for ${data.target_role}`
        : 'Tailored content';

    case 'tailored_profile_data':
      return data.section_type && typeof data.section_type === 'string'
        ? `Enhanced ${formatSectionType(data.section_type)}`
        : 'Enhanced profile data';

    case 'gathered_information':
      return data.section_type && typeof data.section_type === 'string'
        ? `Gathered ${formatSectionType(data.section_type)} info`
        : 'Gathered information';

    default:
      return formatItemLabel(messageType);
  }
}

/**
 * Factory for creating specialist message sending tools
 * Each specialist can have a custom schema for their data payload
 *
 * @param toolName - Name of the tool
 * @param fromSpecialist - Name of the sending specialist
 * @param toSpecialist - Name of the receiving specialist(s) - can be a single string or array of strings
 * @param messageType - Type identifier for the message (e.g., 'extracted_facts')
 * @param dataSchema - Zod schema for validating the message data
 * @param description - Tool description for the LLM
 * @returns A configured DynamicStructuredTool for sending messages
 *
 * @example
 * ```typescript
 * // Single recipient
 * const sendFactsTool = createSendMessageTool(
 *    'store_extracted_facts',
 *    'fact_extractor',
 *    'profile_curator',
 *    'extracted_facts',
 *   extractedFactsDataSchema,
 *   'Send extracted facts to ProfileCurator'
 * );
 *
 * // Multiple recipients
 * const sendFactsTool = createSendMessageTool(
 *    'store_extracted_facts',
 *    'fact_extractor',
 *    ['profile_curator', 'profile_tailor'],
 *    'extracted_facts',
 *   extractedFactsDataSchema,
 *   'Send extracted facts to ProfileCurator and ProfileTailor'
 * );
 * ```
 */
export function createSendMessageTool<T extends ZodSchema>(
  toolName: string,
  fromSpecialist: string,
  toSpecialist: string | string[],
  messageType: string,
  dataSchema: T,
  description: string,
) {
  // Simplified schema without union/transform/pipe to avoid $ref issues with Gemini
  const toolSchema = z.object({
    data: dataSchema.describe(
      'Structured data payload. Must be a valid object matching the expected schema.',
    ),
    user_facing_msg: z
      .string()
      .optional()
      .describe(
        'User-friendly message describing what you accomplished or extracted. ' +
          'Focus on the task/data, not internal processes. ' +
          'Example: "Extracted skills and technologies from your experience"',
      ),
  });

  return new DynamicStructuredTool({
    name: toolName,
    description: description,
    schema: toolSchema,
    // zod 4 cannot resolve the output of an object over a generic `T`.
    func: (args: { data: unknown; user_facing_msg?: string }) => {
      // Handle string input manually in the function
      let data = args.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data) as Record<string, unknown>;
        } catch {
          throw new Error(
            'Invalid data format: expected object or valid JSON string',
          );
        }
      }

      // Support both single and multiple recipients
      const recipients = Array.isArray(toSpecialist)
        ? toSpecialist
        : [toSpecialist];

      // Create a message for each recipient
      const messages: SpecialistMessage[] = recipients.map((recipient) => ({
        id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`,
        from: fromSpecialist,
        to: recipient,
        type: messageType,
        data: data as Record<string, unknown>,
        created_at: Date.now(),
      }));

      // Generate context metadata for UI rendering (use first recipient for display)
      // Note: raw_data is included for UI display purposes, creating intentional duplication
      // with specialist_messages. This allows the frontend to render context without parsing
      // the full message structure.
      const contextMetadata: ContextMetadata = {
        type: 'context_gathering',
        agent: fromSpecialist,
        category: getCategoryLabel(messageType),
        item_label: generateItemLabel(
          messageType,
          data as Record<string, unknown>,
        ),
        item_id: messageType,
        raw_data: data as Record<string, unknown>,
      };

      const recipientsList =
        recipients.length > 1 ? recipients.join(', ') : recipients[0];

      return Promise.resolve(
        JSON.stringify({
          summary: `Sent ${messageType} to ${recipientsList}`,
          specialist_messages: messages,
          user_facing_msg: args.user_facing_msg,
          context_metadata: contextMetadata,
        }),
      );
    },
  });
}
