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
 * Factory for creating specialist message sending tools
 * Each specialist can have a custom schema for their data payload
 *
 * @param toolName - Name of the tool
 * @param fromSpecialist - Name of the sending specialist
 * @param toSpecialist - Name of the receiving specialist
 * @param messageType - Type identifier for the message (e.g., 'extracted_facts')
 * @param dataSchema - Zod schema for validating the message data
 * @param description - Tool description for the LLM
 * @returns A configured DynamicStructuredTool for sending messages
 *
 * @example
 * ```typescript
 * const sendFactsTool = createSendMessageTool(
 *    'store_extracted_facts',
 *    'fact_extractor',
 *    'profile_curator',
 *    'extracted_facts',
 *   extractedFactsDataSchema,
 *   'Send extracted facts to ProfileCurator'
 * );
 * ```
 */
export function createSendMessageTool<T extends ZodSchema>(
  toolName: string,
  fromSpecialist: string,
  toSpecialist: string,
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
    func: (args) => {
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

      const message: SpecialistMessage = {
        id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`,
        from: fromSpecialist,
        to: toSpecialist,
        type: messageType,
        data: data as Record<string, unknown>,
        created_at: Date.now(),
      };

      return Promise.resolve(
        JSON.stringify({
          summary: `Sent ${messageType} to ${toSpecialist}`,
          specialist_messages: [message],
          user_facing_msg: args.user_facing_msg,
        }),
      );
    },
  });
}
