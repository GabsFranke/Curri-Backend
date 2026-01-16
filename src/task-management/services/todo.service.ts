import { Injectable } from '@nestjs/common';
import { TodoRepository } from '../repositories/todo.repository';
import { Todo, TodoStatus } from '@prisma/client';
import { LoggerService } from '../../logger/logger.service';

export interface TodoItem {
  id: string; // Hierarchical ID: "1", "1.1", "1.2.1"
  content?: string; // Optional for status-only updates
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  owner?: string; // Optional: which agent owns this todo
  details?: string; // Optional: additional context, constraints, or requirements
}

@Injectable()
export class TodoService {
  constructor(
    private readonly repository: TodoRepository,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Write todos to the database with merge or replace logic
   * @param sessionId Session ID
   * @param todos Array of todo items
   * @param merge Whether to merge with existing todos or replace
   * @returns Array of all todos after operation
   */
  async writeTodos(
    sessionId: string,
    todos: TodoItem[],
    merge: boolean,
  ): Promise<Todo[]> {
    this.logger.debug(
      `Writing ${todos.length} todos for session ${sessionId} (merge: ${merge})`,
    );

    // Validate all todos before processing
    for (const todo of todos) {
      this.validateTodoId(todo.id);
    }

    if (!merge) {
      // Replace mode: delete only the todos being replaced and their descendants
      // This preserves parent todos and sibling branches
      const todoIdsToReplace = todos.map((t) => t.id);

      // Get all existing todos once
      const allTodos = await this.repository.findBySession(sessionId);

      // Find all todos to delete (the ones being replaced + their descendants)
      const todoIdsToDelete: string[] = [];
      for (const todoId of todoIdsToReplace) {
        const descendants = allTodos.filter(
          (t) => t.todo_id === todoId || t.todo_id.startsWith(`${todoId}.`),
        );
        todoIdsToDelete.push(...descendants.map((t) => t.todo_id));
      }

      // Delete in one batch operation
      if (todoIdsToDelete.length > 0) {
        await this.repository.deleteMany(sessionId, todoIdsToDelete);
        this.logger.debug(
          `Deleted ${todoIdsToDelete.length} todos (including descendants) for session ${sessionId}`,
        );
      }
    }

    // Sort todos by depth to ensure parents are created before children
    // This is critical when merge=false, as we need to create parent todos first
    const sortedTodos = [...todos].sort((a, b) => {
      const aDepth = this.calculateDepth(a.id);
      const bDepth = this.calculateDepth(b.id);
      return aDepth - bDepth;
    });

    // Process each todo
    for (const todo of sortedTodos) {
      const existingTodo = await this.repository.findBySessionAndTodoId(
        sessionId,
        todo.id,
      );

      if (existingTodo) {
        // Update existing todo
        const updateData: {
          content?: string;
          status?: TodoStatus;
          owner?: string;
          details?: string;
        } = {};

        if (todo.content !== undefined) {
          updateData.content = todo.content;
        }
        if (todo.status !== undefined) {
          updateData.status = this.mapStatusToEnum(todo.status);
        }
        if (todo.owner !== undefined) {
          updateData.owner = todo.owner;
        }
        if (todo.details !== undefined) {
          updateData.details = todo.details;
        }

        await this.repository.update(sessionId, todo.id, updateData);
        this.logger.debug(`Updated todo ${todo.id} for session ${sessionId}`);

        // Cascade status updates to all children
        if (todo.status !== undefined) {
          await this.cascadeStatusToChildren(
            sessionId,
            todo.id,
            this.mapStatusToEnum(todo.status),
          );
        }
      } else {
        // Create new todo
        if (!todo.content) {
          throw new Error(
            `Content required for new todo ${todo.id}. Provide content when creating a new todo.`,
          );
        }

        const parentId = this.deriveParentId(todo.id);
        const depth = this.calculateDepth(todo.id);

        // Validate parent exists for child todos
        if (parentId) {
          const parent = await this.repository.findBySessionAndTodoId(
            sessionId,
            parentId,
          );
          if (!parent) {
            throw new Error(
              `Parent todo ${parentId} not found for child ${todo.id}. Create parent todos before creating children.`,
            );
          }
        }

        await this.repository.create({
          sessionId,
          todoId: todo.id,
          content: todo.content,
          status: this.mapStatusToEnum(todo.status),
          owner: todo.owner || null,
          details: todo.details || null,
          parentId,
          depth,
        });
        this.logger.debug(`Created todo ${todo.id} for session ${sessionId}`);
      }
    }

    // Return all todos for the session, sorted hierarchically
    const allTodos = await this.repository.findBySession(sessionId);
    return this.sortTodos(allTodos);
  }

  /**
   * Get all todos for a session
   * @param sessionId Session ID
   * @returns Array of todos sorted hierarchically
   */
  async getTodos(sessionId: string): Promise<Todo[]> {
    this.logger.debug(`Getting todos for session ${sessionId}`);
    const todos = await this.repository.findBySession(sessionId);
    return this.sortTodos(todos);
  }

  /**
   * Get filtered todos for a specific agent based on their tier
   * @param sessionId Session ID
   * @param agentName Agent name
   * @param agentTier Agent tier (supervisor, coordinator, specialist)
   * @returns Filtered array of todos
   */
  async getTodosForAgent(
    sessionId: string,
    agentName: string,
    agentTier: 'supervisor' | 'coordinator' | 'specialist',
  ): Promise<Todo[]> {
    this.logger.debug(
      `Getting todos for ${agentTier} agent ${agentName} in session ${sessionId}`,
    );

    const allTodos = await this.getTodos(sessionId);

    switch (agentTier) {
      case 'supervisor': {
        // Show all top-level todos (depth 0)
        return allTodos.filter((todo) => todo.depth === 0);
      }

      case 'coordinator': {
        // Show the parent todo assigned to this coordinator plus all its children
        const parentTodo = allTodos.find(
          (todo) => todo.owner === agentName && todo.depth === 0,
        );
        if (!parentTodo) {
          return [];
        }
        return allTodos.filter(
          (todo) =>
            todo.todo_id === parentTodo.todo_id ||
            todo.parent_id === parentTodo.todo_id,
        );
      }

      case 'specialist': {
        // Show only the specific todo assigned to this specialist
        return allTodos.filter((todo) => todo.owner === agentName);
      }

      default: {
        this.logger.warn(`Unknown agent tier: ${agentTier as string}`);
        return [];
      }
    }
  }

  /**
   * Cascade status updates to all children of a todo
   * When a parent todo status changes, all its children should inherit that status
   * @param sessionId Session ID
   * @param parentTodoId Parent todo ID
   * @param status New status to cascade
   */
  private async cascadeStatusToChildren(
    sessionId: string,
    parentTodoId: string,
    status: TodoStatus,
  ): Promise<void> {
    // Get all todos for the session
    const allTodos = await this.repository.findBySession(sessionId);

    // Find all children (direct and nested) of this parent
    const children = allTodos.filter(
      (todo) =>
        todo.todo_id !== parentTodoId &&
        todo.todo_id.startsWith(`${parentTodoId}.`),
    );

    if (children.length === 0) {
      return;
    }

    this.logger.debug(
      `Cascading status ${status} from ${parentTodoId} to ${children.length} children`,
    );

    // Update all children with the new status
    for (const child of children) {
      await this.repository.update(sessionId, child.todo_id, { status });
    }
  }

  /**
   * Derive parent ID from a hierarchical todo ID
   * @param todoId Hierarchical todo ID (e.g., "1.2.3")
   * @returns Parent ID or null if top-level
   */
  private deriveParentId(todoId: string): string | null {
    const parts = todoId.split('.');
    if (parts.length === 1) {
      // Top-level todo, no parent
      return null;
    }
    // Remove last part to get parent
    return parts.slice(0, -1).join('.');
  }

  /**
   * Calculate depth from a hierarchical todo ID
   * @param todoId Hierarchical todo ID (e.g., "1.2.3")
   * @returns Depth (0 for "1", 1 for "1.1", 2 for "1.1.1")
   */
  private calculateDepth(todoId: string): number {
    const parts = todoId.split('.');
    return parts.length - 1;
  }

  /**
   * Sort todos hierarchically
   * @param todos Array of todos
   * @returns Sorted array
   */
  private sortTodos(todos: Todo[]): Todo[] {
    return todos.sort((a, b) => {
      const aParts = a.todo_id.split('.').map(Number);
      const bParts = b.todo_id.split('.').map(Number);

      // Compare each level
      for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
        const aVal = aParts[i] || 0;
        const bVal = bParts[i] || 0;

        if (aVal !== bVal) {
          return aVal - bVal;
        }
      }

      return 0;
    });
  }

  /**
   * Validate hierarchical todo ID format
   * @param todoId Todo ID to validate
   * @throws Error if format is invalid
   */
  private validateTodoId(todoId: string): void {
    const hierarchicalIdPattern = /^\d+(\.\d+)*$/;
    if (!hierarchicalIdPattern.test(todoId)) {
      throw new Error(
        `Invalid todo ID format: ${todoId}. Must be hierarchical like "1", "1.1", "1.2.1"`,
      );
    }
  }

  /**
   * Map string status to TodoStatus enum
   * @param status String status
   * @returns TodoStatus enum value
   */
  private mapStatusToEnum(
    status: 'pending' | 'in_progress' | 'completed' | 'cancelled',
  ): TodoStatus {
    const statusMap: Record<string, TodoStatus> = {
      pending: TodoStatus.PENDING,
      in_progress: TodoStatus.IN_PROGRESS,
      completed: TodoStatus.COMPLETED,
      cancelled: TodoStatus.CANCELLED,
    };
    return statusMap[status];
  }
}
