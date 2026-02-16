import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';

/**
 * SpecialistRoutingTool - Routing tool for specialist agents
 *
 * Specialists have a simpler routing model:
 * - They can only route to 'wait_for_user' or '__end__'
 * - They report task status and completed todos
 * - They provide user-facing messages for transparency
 *
 * @example
 * const tool = new SpecialistRoutingTool(logger, todoService, sessionId);
 */
export class SpecialistRoutingTool extends DynamicStructuredTool {
  private readonly logger: LoggerService;
  private static readonly DEFAULT_ALLOWED_TARGETS = [
    'wait_for_user',
    '__end__',
  ];
  private readonly allowedTargets: string[];

  constructor(
    logger?: LoggerService,
    private readonly todoService?: unknown,
    private readonly sessionId?: string,
    allowedTargets?: string[],
  ) {
    // Use provided targets or default to wait_for_user and __end__
    const targets =
      allowedTargets || SpecialistRoutingTool.DEFAULT_ALLOWED_TARGETS;

    const targetEnum = z.enum(targets as [string, ...string[]]);

    super({
      name: 'route_to',
      description: `Routes to the next step or ends your work. Valid targets: ${targets.join(', ')}. Use 'wait_for_user' when you need user input, '__end__' when your task is complete.`,
      schema: z.object({
        next: targetEnum.describe(
          `The target to route to. Must be one of: ${targets.join(', ')}`,
        ),
        reasoning: z
          .string()
          .describe('Brief explanation of why you are routing to this target')
          .optional()
          .default(''),
        user_facing_msg: z
          .string()
          .describe(
            'Brief 5-20 word user-friendly message describing what you accomplished or what you need. ' +
              'Focus on the outcome from the user perspective. ' +
              'Examples: "Work experience section updated", "Need job description to continue", "Profile analysis complete"',
          )
          .optional()
          .default(''),
        task_status: z
          .enum(['completed', 'failed', 'in_progress', 'blocked'])
          .describe(
            'Status of your task:\n' +
              '- "completed": Task finished successfully\n' +
              '- "failed": Task could not be completed\n' +
              '- "in_progress": Still working, need intermediate step\n' +
              '- "blocked": Cannot proceed without additional input',
          ),
        completed_todos: z
          .array(z.string())
          .optional()
          .describe(
            'Array of todo IDs you completed (e.g., ["1.1", "1.2"]). ' +
              'Include ALL todos you finished to help track progress.',
          ),
      }),
      func: async ({
        next,
        reasoning,
        user_facing_msg,
        task_status,
        completed_todos,
      }: {
        next: string;
        reasoning?: string;
        user_facing_msg?: string;
        task_status: 'completed' | 'failed' | 'in_progress' | 'blocked';
        completed_todos?: string[];
      }) => {
        try {
          this.logger.debug(
            `Specialist routing: next=${next}, task_status=${task_status}${completed_todos && completed_todos.length > 0 ? `, completed_todos=[${completed_todos.join(', ')}]` : ''}${reasoning && reasoning.trim() ? `, reasoning=${reasoning}` : ''}`,
          );

          if (user_facing_msg) {
            this.logger.debug(`User-facing message: ${user_facing_msg}`);
          }

          // Auto-complete todos if provided
          if (
            completed_todos &&
            completed_todos.length > 0 &&
            this.todoService &&
            this.sessionId
          ) {
            try {
              this.logger.debug(
                `Auto-completing ${completed_todos.length} todo(s): ${completed_todos.join(', ')}`,
              );

              // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment
              const service = this.todoService as any;
              for (const todoId of completed_todos) {
                // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
                await service.writeTodos(
                  this.sessionId,
                  [
                    {
                      id: todoId,
                      status: 'completed' as const,
                    },
                  ],
                  'update', // Use 'update' operation to modify existing todos
                );
              }

              this.logger.debug(
                `Successfully marked ${completed_todos.length} todo(s) as completed`,
              );
            } catch (todoError) {
              this.logger.error(
                `Failed to auto-complete todos: ${getErrorMessage(todoError)}`,
              );
            }
          }

          const result = {
            next_agent: next,
            task_status,
            ...(completed_todos &&
              completed_todos.length > 0 && { completed_todos }),
            ...(reasoning && reasoning.trim() && { reasoning }),
            ...(user_facing_msg &&
              user_facing_msg.trim() && { user_facing_msg }),
          };

          return Promise.resolve(JSON.stringify(result));
        } catch (error) {
          const contextMessage = `Error in SpecialistRoutingTool while routing to ${next}`;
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
    this.logger.setContext(SpecialistRoutingTool.name);
    this.allowedTargets = targets;
  }

  static getAllowedTargets(): string[] {
    return [...SpecialistRoutingTool.DEFAULT_ALLOWED_TARGETS];
  }

  getAllowedTargets(): string[] {
    return [...this.allowedTargets];
  }
}
