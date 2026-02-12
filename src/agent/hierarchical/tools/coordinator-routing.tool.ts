import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';

/**
 * CoordinatorRoutingTool - Routing tool for coordinator agents
 *
 * Coordinators orchestrate specialists and can:
 * - Delegate to a single specialist with a prompt
 * - Define a sequence of specialists to execute
 * - Report task status and completed todos
 * - Provide user-facing messages
 *
 * @example
 * // Single delegation
 * route_to({
 *   single: { agent: 'fact_extractor', reasoning: '...', prompt: '...' },
 *   user_facing_msg: '...'
 * })
 *
 * // Sequence delegation
 * route_to({
 *   delegate_sequence: [
 *     { agent: 'fact_extractor', reasoning: '...', prompt: '...' },
 *     { agent: 'profile_curator', reasoning: '...', prompt: '...' }
 *   ],
 *   user_facing_msg: '...'
 * })
 */
export class CoordinatorRoutingTool extends DynamicStructuredTool {
  private readonly logger: LoggerService;

  constructor(
    private readonly allowedSpecialists: string[],
    logger?: LoggerService,
  ) {
    super({
      name: 'route_to',
      description: `Delegates work to specialist agents or signals completion. You must use EITHER 'single' for one specialist OR 'delegate_sequence' for multiple specialists, never both. Available specialists: ${allowedSpecialists.join(', ')}.`,
      schema: z
        .object({
          // Single delegation
          single: z
            .object({
              agent: z
                .string()
                .describe(
                  `Name of the specialist to delegate to. Must be one of: ${allowedSpecialists.join(', ')}`,
                ),
              reasoning: z
                .string()
                .optional()
                .describe(
                  'Brief explanation of why you are delegating to this specialist',
                ),
              prompt: z
                .string()
                .optional()
                .describe(
                  'Focused instruction for the specialist. Keep it concise - highlight what to focus on or specific constraints.',
                ),
            })
            .optional()
            .describe(
              'Use this for single specialist delegation. Provide agent name, optional reasoning, and optional prompt.',
            ),

          // Sequence delegation
          delegate_sequence: z
            .array(
              z.object({
                agent: z
                  .string()
                  .describe('Name of the specialist agent to execute'),
                reasoning: z
                  .string()
                  .optional()
                  .describe('Why this specialist is needed in the sequence'),
                prompt: z
                  .string()
                  .optional()
                  .describe('Instruction for this specialist'),
              }),
            )
            .optional()
            .describe(
              'Use this to chain specialists without returning to coordinator between steps. ' +
                'Useful for known patterns like "extract facts then store in database".',
            ),

          // Common fields
          user_facing_msg: z
            .string()
            .optional()
            .describe(
              'Brief 5-20 word user-friendly message describing what work will be done. ' +
                'Focus on the task from user perspective. ' +
                'Examples: "Building your work experience section", "Tailoring CV for Software Engineer role"',
            ),
        })
        .refine(
          (data) => {
            // Must have either single OR delegate_sequence, but not both
            const hasSingle = !!data.single;
            const hasSequence =
              !!data.delegate_sequence && data.delegate_sequence.length > 0;
            return hasSingle !== hasSequence; // XOR: exactly one must be true
          },
          {
            message:
              'Must provide either "single" for single delegation OR "delegate_sequence" for sequence delegation, but not both',
          },
        ),
      func: async ({
        single,
        delegate_sequence,
        user_facing_msg,
      }: {
        single?: {
          agent: string;
          reasoning?: string;
          prompt?: string;
        };
        delegate_sequence?: {
          agent: string;
          reasoning?: string;
          prompt?: string;
        }[];
        user_facing_msg?: string;
      }) => {
        try {
          const isDelegateSequence =
            delegate_sequence && delegate_sequence.length > 0;
          const target = isDelegateSequence
            ? `sequence[${delegate_sequence.map((s) => s.agent).join(' -> ')}]`
            : single?.agent;

          this.logger.debug(
            `Coordinator routing: ${isDelegateSequence ? 'sequence' : 'single'}=${target}${single?.reasoning && single.reasoning.trim() ? `, reasoning=${single.reasoning}` : ''}`,
          );

          if (user_facing_msg) {
            this.logger.debug(`User-facing message: ${user_facing_msg}`);
          }

          // Validate specialist names
          const specialistsToValidate = isDelegateSequence
            ? delegate_sequence.map((s) => s.agent)
            : [single!.agent];

          for (const specialist of specialistsToValidate) {
            if (!this.allowedSpecialists.includes(specialist)) {
              throw new Error(
                `Invalid specialist: ${specialist}. Allowed: ${this.allowedSpecialists.join(', ')}`,
              );
            }
          }

          // Build result based on delegation type
          let result: Record<string, unknown>;

          if (isDelegateSequence) {
            result = {
              delegate_sequence,
              // Set next_agent to signal routing decision was made
              // The sequence_router will handle popping the first specialist
              next_agent: 'sequence_router',
              ...(user_facing_msg &&
                user_facing_msg.trim() && { user_facing_msg }),
            };
          } else {
            // Single delegation - single is guaranteed to exist here due to XOR validation
            const singleData = single!;
            result = {
              next_agent: singleData.agent,
              ...(singleData.prompt &&
                singleData.prompt.trim() && { prompt: singleData.prompt }),
              ...(singleData.reasoning &&
                singleData.reasoning.trim() && {
                  reasoning: singleData.reasoning,
                }),
              ...(user_facing_msg &&
                user_facing_msg.trim() && { user_facing_msg }),
            };
          }

          return Promise.resolve(JSON.stringify(result));
        } catch (error) {
          const contextMessage = `Error in CoordinatorRoutingTool`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return Promise.resolve(
            `Error: Could not complete routing. Details: ${getErrorMessage(error)}`,
          );
        }
      },
    });

    this.logger = logger || new LoggerService();
    this.logger.setContext(CoordinatorRoutingTool.name);
  }

  getAllowedSpecialists(): string[] {
    return [...this.allowedSpecialists];
  }
}
