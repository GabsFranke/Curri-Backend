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
  operation: z
    .enum(['create', 'update', 'replace_all'])
    .describe(
      'Operation type:\n' +
        '- "create": Add new todos (fails if todo ID already exists)\n' +
        '- "update": Update existing todos (fails if todo ID does not exist)\n' +
        '- "replace_all": Delete ALL existing todos and create new ones (use with caution!)',
    )
    .default('create'),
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
              'Todo description. Required for "create" operation, optional for "update".',
            )
            .optional(),
          status: z
            .enum(['pending', 'in_progress', 'completed', 'cancelled'])
            .describe('Current status of the todo')
            .optional(),
          owner: z
            .string()
            .describe(
              'Agent responsible for this todo (e.g., "profiling_coordinator", "application_coordinator").',
            )
            .optional(),
          details: z
            .string()
            .describe(
              'Additional context, constraints, or requirements for this task. Helps the assigned agent understand what to focus on.',
            )
            .optional(),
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
- Create a plan by defining top-level todos (supervisor) - use operation: "create"
- Break down work into subtasks (coordinators) - use operation: "create"
- Update todo status as work progresses (all agents) - use operation: "update"

Hierarchical ID structure:
- Top-level: "1", "2", "3" (supervisor creates these)
- Second-level: "1.1", "1.2", "1.3" (coordinators create these under their parent)
- Third-level: "1.1.1", "1.1.2" (specialists can create these if needed)

Operations:
- "create": Add new todos (default). Fails if todo ID already exists. Use this when adding new tasks.
- "update": Modify existing todos. Fails if todo ID doesn't exist. Use this to change status, owner, or details.
- "replace_all": Delete ALL todos and create new ones. DANGEROUS - only use when completely restarting the plan.

Status values:
- pending: Todo not yet started
- in_progress: Todo currently being worked on
- completed: Todo finished successfully
- cancelled: Todo no longer needed`,
      schema: todoWriteSchema,
      func: async (args: TodoWriteInput): Promise<string> => {
        this.logger.debug(
          `todo_write called for session ${this.sessionId} with ${args.todos.length} todos (operation: ${args.operation})`,
        );

        const userFacingMsg = args.user_facing_msg;

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Validate input
          const validatedInput = todoWriteSchema.parse(args);

          // Convert to TodoItem format
          const todoItems: TodoItem[] = validatedInput.todos.map((todo) => {
            const item: TodoItem = {
              id: todo.id,
            };
            if (todo.content !== undefined) item.content = todo.content;
            if (todo.status !== undefined) item.status = todo.status;
            if (todo.owner !== undefined) item.owner = todo.owner;
            if (todo.details !== undefined) item.details = todo.details;
            return item;
          });

          // Call TodoService with appropriate operation
          const updatedTodos = await this.todoService.writeTodos(
            this.sessionId,
            todoItems,
            validatedInput.operation,
          );

          // Format response
          const response = this.formatSuccessResponse(
            updatedTodos,
            validatedInput.operation,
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
  }

  /**
   * Format successful response with current todo list
   */
  private formatSuccessResponse(
    todos: Todo[],
    operation: 'create' | 'update' | 'replace_all',
    userFacingMsg?: string,
  ): string {
    const operationText = {
      create: 'created',
      update: 'updated',
      replace_all: 'replaced all',
    }[operation];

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
      summary: `Successfully ${operationText} todos. Current todo list:\n\n${todoList}\n\nTotal: ${todos.length} todo(s)`,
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
