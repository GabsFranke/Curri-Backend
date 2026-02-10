import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';

/**
 * RoutingTool - A tool for agents to indicate their routing decisions
 *
 * This tool replaces XML-based routing with a type-safe, validated approach.
 * Each agent tier receives a RoutingTool configured with its allowed targets.
 *
 * @example
 * // Supervisor routing
 * const tool = new RoutingTool(['application_coordinator', 'profiling_coordinator', '__end__'], logger);
 *
 * // Specialist routing
 * const tool = new RoutingTool(['wait_for_user', '__end__'], logger);
 */
export class RoutingTool extends DynamicStructuredTool {
  private readonly logger: LoggerService;

  constructor(
    private readonly allowedTargets: string[],
    logger?: LoggerService,
    private readonly todoService?: unknown, // Optional TodoService for auto-completing todos
    private readonly sessionId?: string, // Optional sessionId for todo updates
  ) {
    // Create dynamic Zod enum from allowed targets
    const targetEnum = z.enum(allowedTargets as [string, ...string[]]);

    super({
      name: 'route_to',
      description: `Routes to the next agent or ends the conversation. Valid targets: ${allowedTargets.join(', ')}. Use this tool to indicate where the conversation should go next. You can call this tool alongside other tools in the same response.`,
      schema: z.object({
        next: targetEnum.describe(
          `The target to route to. Must be one of: ${allowedTargets.join(', ')}`,
        ),
        reasoning: z
          .string()
          .describe('Brief explanation of why you are routing to this target')
          .optional()
          .default(''),
        prompt: z
          .string()
          .describe(
            'Brief, focused instruction for the target agent. Keep it concise - the agent already has context from history and state. Use this to highlight what to focus on or any specific constraints, not to repeat information.',
          )
          .optional()
          .default(''),
        user_facing_msg: z
          .string()
          .describe(
            'Brief 5-20 word user-friendly message describing what work will be done next. ' +
              'Focus on the task or goal from the user perspective. ' +
              'DO NOT mention: routing, agents, coordinators, specialists, or technical hierarchy. ' +
              'Examples: "Building your work experience section", "Tailoring CV for Software Engineer role", "Analyzing job requirements"',
          )
          .optional()
          .default(''),
        delegate_sequence: z
          .array(
            z.object({
              agent: z
                .string()
                .describe('Name of the specialist agent to execute'),
              prompt: z
                .string()
                .optional()
                .describe(
                  'Optional instruction for this specialist in the sequence',
                ),
            }),
          )
          .optional()
          .describe(
            'Optional: Define a sequence of specialists to execute without returning to coordinator. ' +
              'Use this for known patterns like "extract facts then store in database". ' +
              'The coordinator maintains control but reduces round-trip overhead.',
          ),
        task_status: z
          .enum(['completed', 'failed', 'in_progress', 'blocked'])
          .optional()
          .describe(
            'Status of the task you were working on. Use this to signal completion or issues:\n' +
              '- "completed": Task finished successfully, ready to return control\n' +
              '- "failed": Task could not be completed, needs coordinator attention\n' +
              '- "in_progress": Still working, routing for intermediate step (e.g., wait_for_user)\n' +
              '- "blocked": Cannot proceed without additional input or resolution',
          ),
        completed_todos: z
          .array(z.string())
          .optional()
          .describe(
            'Array of todo IDs you completed during this work (e.g., ["1.1", "1.2"]). ' +
              'Include ALL todos you finished. This helps the coordinator track progress accurately. ' +
              'If you completed multiple todos, list them all.',
          ),
      }),
      func: async ({
        next,
        reasoning,
        prompt,
        user_facing_msg,
        delegate_sequence,
        task_status,
        completed_todos,
      }: {
        next: string;
        reasoning?: string;
        prompt?: string;
        user_facing_msg?: string;
        delegate_sequence?: { agent: string; prompt?: string }[];
        task_status?: 'completed' | 'failed' | 'in_progress' | 'blocked';
        completed_todos?: string[];
      }) => {
        try {
          this.logger.debug(
            `Routing decision: next=${next}${task_status ? `, task_status=${task_status}` : ''}${completed_todos && completed_todos.length > 0 ? `, completed_todos=[${completed_todos.join(', ')}]` : ''}${reasoning && reasoning.trim() ? `, reasoning=${reasoning}` : ''}${prompt && prompt.trim() ? `, prompt=${prompt.substring(0, 50)}...` : ''}${delegate_sequence ? `, sequence=[${delegate_sequence.map((s: { agent: string; prompt?: string }) => s.agent).join(' -> ')}]` : ''}`,
          );

          if (user_facing_msg) {
            this.logger.debug(`User-facing message: ${user_facing_msg}`);
          }

          // Auto-complete todos if provided and TodoService is available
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

              // Mark each todo as completed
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
                      // content: undefined - omit to preserve existing content
                    },
                  ],
                  true, // merge mode - only update status
                );
              }

              this.logger.debug(
                `Successfully marked ${completed_todos.length} todo(s) as completed`,
              );
            } catch (todoError) {
              // Log error but don't fail routing - coordinator can still see completed_todos in context
              this.logger.error(
                `Failed to auto-complete todos: ${getErrorMessage(todoError)}`,
              );
            }
          }

          // Return structured result as JSON string that will be parsed by tool node
          const result = {
            next_agent: next,
            ...(task_status && { task_status }),
            ...(completed_todos &&
              completed_todos.length > 0 && { completed_todos }),
            ...(reasoning && reasoning.trim() && { reasoning }),
            ...(prompt && prompt.trim() && { prompt }),
            ...(user_facing_msg &&
              user_facing_msg.trim() && { user_facing_msg }),
            ...(delegate_sequence &&
              delegate_sequence.length > 0 && { delegate_sequence }),
          };

          // Return JSON string so tool node can parse and extract routing info
          return Promise.resolve(JSON.stringify(result));
        } catch (error) {
          const contextMessage = `Error in RoutingTool while routing to ${next}`;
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
    this.logger.setContext(RoutingTool.name);
  }

  /**
   * Get the allowed targets for this routing tool instance
   */
  getAllowedTargets(): string[] {
    return [...this.allowedTargets];
  }
}
