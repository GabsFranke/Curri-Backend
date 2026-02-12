import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';

/**
 * SupervisorRoutingTool - Routing tool for supervisor agents
 *
 * Supervisors have the highest-level routing decisions:
 * - Route to coordinators or end the conversation
 * - Provide reasoning for routing decisions
 * - Provide user-facing messages for transparency
 *
 * @example
 * const tool = new SupervisorRoutingTool(['application_coordinator', 'profiling_coordinator', '__end__'], logger);
 */
export class SupervisorRoutingTool extends DynamicStructuredTool {
  private readonly logger: LoggerService;

  constructor(
    private readonly allowedTargets: string[],
    logger?: LoggerService,
  ) {
    const targetEnum = z.enum(allowedTargets as [string, ...string[]]);

    super({
      name: 'route_to',
      description: `Routes to the next coordinator or ends the conversation. Valid targets: ${allowedTargets.join(', ')}. Use this to direct high-level workflow between major domains.`,
      schema: z.object({
        next: targetEnum.describe(
          `The target to route to. Must be one of: ${allowedTargets.join(', ')}`,
        ),
        reasoning: z
          .string()
          .describe(
            'Brief explanation of why you are routing to this coordinator',
          )
          .optional()
          .default(''),
        user_facing_msg: z
          .string()
          .describe(
            'Brief 5-20 word user-friendly message describing what domain will be handled next. ' +
              'Focus on the high-level goal from user perspective. ' +
              'DO NOT mention coordinators or technical hierarchy. ' +
              'Examples: "Working on your CV application", "Building your profile", "Analyzing job requirements"',
          )
          .optional()
          .default(''),
      }),
      func: async ({
        next,
        reasoning,
        user_facing_msg,
      }: {
        next: string;
        reasoning?: string;
        user_facing_msg?: string;
      }) => {
        try {
          this.logger.debug(
            `Supervisor routing: next=${next}${reasoning && reasoning.trim() ? `, reasoning=${reasoning}` : ''}`,
          );

          if (user_facing_msg) {
            this.logger.debug(`User-facing message: ${user_facing_msg}`);
          }

          const result = {
            next_agent: next,
            ...(reasoning && reasoning.trim() && { reasoning }),
            ...(user_facing_msg &&
              user_facing_msg.trim() && { user_facing_msg }),
          };

          return Promise.resolve(JSON.stringify(result));
        } catch (error) {
          const contextMessage = `Error in SupervisorRoutingTool while routing to ${next}`;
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
    this.logger.setContext(SupervisorRoutingTool.name);
  }

  getAllowedTargets(): string[] {
    return [...this.allowedTargets];
  }
}
