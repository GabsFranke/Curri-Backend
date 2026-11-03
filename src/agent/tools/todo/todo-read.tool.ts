import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { LoggerService } from '../../../logger/logger.service';
import { TodoService } from '../../../task-management/services/todo.service';
import { Todo } from '@prisma/client';

/**
 * Zod schema for read_todo tool input validation
 */
const todoReadSchema = z.object({
  filter: z
    .enum(['all', 'pending', 'in_progress', 'completed', 'cancelled'])
    .describe(
      'Filter todos by status:\n' +
        '- "all": Show all todos (default)\n' +
        '- "pending": Show only pending todos\n' +
        '- "in_progress": Show only in-progress todos\n' +
        '- "completed": Show only completed todos\n' +
        '- "cancelled": Show only cancelled todos',
    )
    .optional(),
  include_details: z
    .boolean()
    .describe(
      'Include detailed information (owner, details field) for each todo',
    )
    .optional(),
});

type TodoReadInput = z.infer<typeof todoReadSchema>;

/**
 * Langchain StructuredTool for reading hierarchical todos
 * Allows coordinators and supervisors to check current todo state
 */
export class TodoReadTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private readonly todoService: TodoService,
    private readonly sessionId: string,
  ) {
    super({
      name: 'read_todo',
      description: `Read and inspect the current state of todos for this session.

Use this tool to:
- Check the status of all todos or filter by status
- See which tasks are pending, in progress, completed, or cancelled
- Verify todo ownership and assignments
- Review task details and context

This is useful when you need to:
- Make routing decisions based on current task status
- Check if specific todos are completed before proceeding
- Understand what work has been done and what remains
- Debug issues with task coordination

The tool returns a formatted list of todos with their current status, owner, and optional details.`,
      schema: todoReadSchema,
      func: async (args: TodoReadInput): Promise<string> => {
        this.logger.debug(
          `read_todo called for session ${this.sessionId} with filter: ${args.filter}`,
        );

        // Validate input
        const validatedInput = todoReadSchema.parse(args);

        const filter = validatedInput.filter ?? 'all';
        const includeDetails = validatedInput.include_details ?? true;

        // Get all todos for the session
        const allTodos = await this.todoService.getTodos(this.sessionId);

        // Apply status filter
        let filteredTodos = allTodos;
        if (filter !== 'all') {
          const statusFilter = filter.toUpperCase();
          filteredTodos = allTodos.filter(
            (todo) => todo.status === statusFilter,
          );
        }

        // Format response
        const response = this.formatTodoList(
          filteredTodos,
          filter,
          includeDetails,
        );

        this.logger.debug(
          `read_todo completed: found ${filteredTodos.length} todos (filter: ${filter})`,
        );

        return response;
      },
    });

    this.logger.setContext('TodoReadTool');
  }

  /**
   * Format todo list for display
   */
  private formatTodoList(
    todos: Todo[],
    filter: string,
    includeDetails: boolean,
  ): string {
    if (todos.length === 0) {
      const filterText = filter === 'all' ? '' : ` with status "${filter}"`;
      return JSON.stringify({
        summary: `No todos found${filterText}.`,
        count: 0,
        todos: [],
      });
    }

    const todoList = todos
      .map((todo) => {
        const statusIcon = this.getStatusIcon(todo.status);
        const indent = '  '.repeat(todo.depth);

        let line = `${indent}${statusIcon} ${todo.todo_id}: ${todo.content}`;

        if (includeDetails) {
          const ownerInfo = todo.owner ? ` [${todo.owner}]` : ' [unassigned]';
          line += ownerInfo;

          if (todo.details) {
            line += `\n${indent}  Details: ${todo.details}`;
          }
        }

        return line;
      })
      .join('\n');

    const filterText =
      filter === 'all'
        ? 'All'
        : `${filter.charAt(0).toUpperCase() + filter.slice(1)}`;
    const summary = `${filterText} todos (${todos.length} total):\n\n${todoList}`;

    return JSON.stringify({
      summary,
      count: todos.length,
      filter,
    });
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
