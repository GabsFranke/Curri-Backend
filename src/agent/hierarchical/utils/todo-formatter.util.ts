import { Todo, TodoStatus } from '@prisma/client';

/**
 * Utility class for formatting todos for display in agent prompts
 */
export class TodoFormatter {
  /**
   * Format todos for supervisor agent (show top-level todos only)
   * @param todos Array of todos (should already be filtered to depth 0)
   * @returns Formatted string for system prompt
   */
  static formatForSupervisor(todos: Todo[]): string {
    if (todos.length === 0) {
      return '';
    }

    const lines = ['[TODOS]'];
    for (const todo of todos) {
      lines.push(this.formatTodo(todo));
    }

    return lines.join('\n');
  }

  /**
   * Format todos for coordinator agent (show parent + children)
   * @param todos Array of todos (should include parent and children)
   * @param coordinatorName Name of the coordinator agent
   * @returns Formatted string for system prompt
   */
  static formatForCoordinator(todos: Todo[], coordinatorName: string): string {
    if (todos.length === 0) {
      return '';
    }

    // Find the parent todo (depth 0, owned by this coordinator)
    const parentTodo = todos.find(
      (todo) => todo.depth === 0 && todo.owner === coordinatorName,
    );

    if (!parentTodo) {
      return '';
    }

    const lines = ['[TODOS]'];
    lines.push(this.formatTodo(parentTodo));

    // Find and format children
    const children = todos.filter(
      (todo) => todo.parent_id === parentTodo.todo_id,
    );
    for (const child of children) {
      lines.push(this.formatTodo(child));
    }

    return lines.join('\n');
  }

  /**
   * Format todos for specialist agent (show assigned todo only)
   * @param todos Array of todos (should be filtered to specialist's assigned todo)
   * @param specialistName Name of the specialist agent
   * @returns Formatted string for system prompt
   */
  static formatForSpecialist(todos: Todo[], specialistName: string): string {
    if (todos.length === 0) {
      return '';
    }

    // Find the todo assigned to this specialist
    const assignedTodo = todos.find((todo) => todo.owner === specialistName);

    if (!assignedTodo) {
      return '';
    }

    const lines = ['[TODOS]'];
    lines.push(this.formatTodo(assignedTodo));

    return lines.join('\n');
  }

  /**
   * Format a single todo with status icon and indentation
   * @param todo Todo to format
   * @returns Formatted string
   */
  private static formatTodo(todo: Todo): string {
    const icon = this.getStatusIcon(todo.status);
    const indent = '  '.repeat(todo.depth);
    const owner = todo.owner ? ` [${todo.owner}]` : '';
    const details = todo.details ? `\n${indent}  Details: ${todo.details}` : '';

    return `${indent}${icon} ${todo.todo_id}: ${todo.content}${owner}${details}`;
  }

  /**
   * Get status icon for a todo
   * @param status Todo status
   * @returns Status icon character
   */
  private static getStatusIcon(status: TodoStatus): string {
    switch (status) {
      case TodoStatus.PENDING:
        return '○';
      case TodoStatus.IN_PROGRESS:
        return '⋯';
      case TodoStatus.COMPLETED:
        return '✓';
      case TodoStatus.CANCELLED:
        return '✗';
      default:
        return '○';
    }
  }
}
