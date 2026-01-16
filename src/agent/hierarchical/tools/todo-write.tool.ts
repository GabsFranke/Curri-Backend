import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { LoggerService } from '../../../logger/logger.service';
import {
  TodoService,
  TodoItem,
} from '../../../task-management/services/todo.service';
import { Todo } from '@prisma/client';

/**
 * Zod schema for todo_write tool input validation
 */
const todoWriteSchema = z.object({
  merge: z
    .boolean()
    .describe(
      'Whether to merge with existing todos (true) or replace all todos (false)',
    ),
  todos: z
    .array(
      z
        .object({
          id: z
            .string()
            .describe(
              'Hierarchical ID like "1", "1.1", "1.2.1". Use simple numbers for top-level todos.',
            ),
          content: z
            .string()
            .describe(
              'Todo description. Required for new todos, use empty string for status-only updates.',
            )
            .default(''),
          status: z
            .enum(['pending', 'in_progress', 'completed', 'cancelled'])
            .describe('Current status of the todo'),
          owner: z
            .string()
            .describe(
              'Agent responsible for this todo (e.g., "profiling_coordinator", "application_coordinator"). Use empty string if not applicable.',
            )
            .default(''),
          details: z
            .string()
            .describe(
              'Additional context, constraints, or requirements for this task. Helps the assigned agent understand what to focus on.',
            )
            .default(''),
        })
        .strict(), // Prevent extra fields in todo items
    )
    .min(1)
    .describe(
      'Array of todo items to create or update. NOTE: user_facing_msg goes at the root level, NOT inside todo items.',
    ),
  user_facing_msg: z
    .string()
    .describe(
      'REQUIRED at root level (not inside todos array). Brief 5-10 word message describing the TODO LIST action with context. ' +
        'Format: [Action] + "task(s)" + "for" + [context]. Actions: creating, updating, marking, completing. ' +
        'Examples: "Creating task for CV generation", "Updating tasks for profile import", "Marking analysis tasks complete"',
    ),
});

type TodoWriteInput = z.infer<typeof todoWriteSchema>;

/**
 * Langchain StructuredTool for managing hierarchical todos
 * Agents use this tool to create, update, and track work across the agent hierarchy
 */
export class TodoWriteTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private readonly todoService: TodoService,
    private readonly sessionId: string,
  ) {
    super({
      name: 'todo_write',
      description: `Create, update, or manage hierarchical todos for task tracking and coordination.

Use this tool to:
- Create a plan by defining top-level todos (supervisor)
- Break down work into subtasks (coordinators)
- Update todo status as work progresses (all agents)

Hierarchical ID structure:
- Top-level: "1", "2", "3" (supervisor creates these)
- Second-level: "1.1", "1.2", "1.3" (coordinators create these under their parent)
- Third-level: "1.1.1", "1.1.2" (specialists can create these if needed)

Merge behavior:
- merge: false → Replace all existing todos with the provided list
- merge: true → Update existing todos and add new ones, keeping unchanged todos

Status values:
- pending: Todo not yet started
- in_progress: Todo currently being worked on
- completed: Todo finished successfully
- cancelled: Todo no longer needed`,
      schema: todoWriteSchema,
      func: async (args: TodoWriteInput): Promise<string> => {
        this.logger.debug(
          `todo_write called for session ${this.sessionId} with ${args.todos.length} todos (merge: ${args.merge})`,
        );

        const userFacingMsg = args.user_facing_msg;

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Validate input
          const validatedInput = todoWriteSchema.parse(args);

          // Convert to TodoItem format
          const todoItems: TodoItem[] = validatedInput.todos.map((todo) => ({
            id: todo.id,
            content: todo.content || undefined,
            status: todo.status,
            owner: todo.owner || undefined,
            details: todo.details || undefined,
          }));

          // Call TodoService to persist todos
          const updatedTodos = await this.todoService.writeTodos(
            this.sessionId,
            todoItems,
            validatedInput.merge,
          );

          // Format response
          const response = this.formatSuccessResponse(
            updatedTodos,
            validatedInput.merge,
            userFacingMsg,
          );

          this.logger.debug(
            `todo_write completed successfully for session ${this.sessionId}`,
          );

          return response;
        } catch (error) {
          const errorMessage = this.formatErrorResponse(error, userFacingMsg);
          this.logger.error(
            `Error in todo_write for session ${this.sessionId}:`,
            errorMessage,
          );
          return errorMessage;
        }
      },
    });

    this.logger.setContext('TodoWriteTool');
    this.logger.setPath('task-management/tools');
  }

  /**
   * Format successful response with current todo list
   */
  private formatSuccessResponse(
    todos: Todo[],
    merge: boolean,
    userFacingMsg?: string,
  ): string {
    const operation = merge ? 'merged' : 'replaced';
    const todoList = todos
      .map((todo) => {
        const statusIcon = this.getStatusIcon(todo.status);
        const ownerInfo = todo.owner ? ` [${todo.owner}]` : '';
        const indent = '  '.repeat(todo.depth);
        const detailsInfo = todo.details
          ? `\n${indent}  Details: ${todo.details}`
          : '';
        return `${indent}${statusIcon} ${todo.todo_id}: ${todo.content}${ownerInfo}${detailsInfo}`;
      })
      .join('\n');

    const result = {
      summary: `Successfully ${operation} todos. Current todo list:\n\n${todoList}\n\nTotal: ${todos.length} todo(s)`,
      user_facing_msg: userFacingMsg,
    };

    return JSON.stringify(result);
  }

  /**
   * Format error response with user-friendly message
   */
  private formatErrorResponse(error: unknown, userFacingMsg?: string): string {
    let errorMessage: string;

    if (error instanceof z.ZodError) {
      // Validation error
      const issues = error.issues
        .map((issue) => `- ${issue.path.join('.')}: ${issue.message}`)
        .join('\n');
      errorMessage = `Validation error:\n${issues}\n\nPlease check your input and try again.`;
    } else if (error instanceof Error) {
      // Known error with message
      errorMessage = `Error: ${error.message}`;
    } else {
      // Unknown error
      errorMessage = `Error: An unexpected error occurred. Please try again.`;
    }

    const result = {
      error: errorMessage,
      user_facing_msg: userFacingMsg,
    };

    return JSON.stringify(result);
  }

  /**
   * Get status icon for display
   */
  private getStatusIcon(status: string): string {
    const iconMap: Record<string, string> = {
      PENDING: '○',
      IN_PROGRESS: '⋯',
      COMPLETED: '✓',
      CANCELLED: '✗',
    };
    return iconMap[status] || '○';
  }
}
