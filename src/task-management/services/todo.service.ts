import { Injectable } from '@nestjs/common';
import { TodoRepository } from '../repositories/todo.repository';
import { Todo, TodoStatus } from '@prisma/client';
import { LoggerService } from '../../logger/logger.service';

export interface TodoItem {
  id: string; // Hierarchical ID: "1", "1.1", "1.2.1"
  content?: string; // Optional for status-only updates
  status?: 'pending' | 'in_progress' | 'completed' | 'cancelled';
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
   * Write todos to the database with create, update, or replace_all logic
   * @param sessionId Session ID
   * @param todos Array of todo items
   * @param operation Operation type: 'create', 'update', or 'replace_all'
   * @returns Array of all todos after operation
   */
  async writeTodos(
    sessionId: string,
    todos: TodoItem[],
    operation: 'create' | 'update' | 'replace_all',
  ): Promise<Todo[]> {
    this.logger.debug(
      `Writing ${todos.length} todos for session ${sessionId} (operation: ${operation})`,
    );

    // Validate all todos before processing
    for (const todo of todos) {
      this.validateTodoId(todo.id);
    }

    if (operation === 'replace_all') {
      // Delete ALL existing todos for this session
      const allTodos = await this.repository.findBySession(sessionId);
      if (allTodos.length > 0) {
        const allTodoIds = allTodos.map((t) => t.todo_id);
        await this.repository.deleteMany(sessionId, allTodoIds);
        this.logger.debug(
          `Deleted all ${allTodoIds.length} todos for session ${sessionId}`,
        );
      }
    }

    // Sort todos by depth to ensure parents are created before children
    const sortedTodos = [...todos].sort((a, b) => {
      const aDepth = this.calculateDepth(a.id);
      const bDepth = this.calculateDepth(b.id);
      return aDepth - bDepth;
    });

    // Process each todo based on operation
    for (const todo of sortedTodos) {
      const existingTodo = await this.repository.findBySessionAndTodoId(
        sessionId,
        todo.id,
      );

      if (operation === 'create') {
        // CREATE: Fail if todo already exists
        if (existingTodo) {
          throw new Error(
            `Todo ${todo.id} already exists. Use operation: "update" to modify existing todos.`,
          );
        }

        // Validate required fields for creation
        if (!todo.content) {
          throw new Error(
            `Content required for new todo ${todo.id}. Provide content when creating a new todo.`,
          );
        }
        if (!todo.status) {
          throw new Error(
            `Status required for new todo ${todo.id}. Provide status when creating a new todo.`,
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
      } else if (operation === 'update') {
        // UPDATE: Fail if todo doesn't exist
        if (!existingTodo) {
          throw new Error(
            `Todo ${todo.id} not found. Use operation: "create" to add new todos.`,
          );
        }

        // Build update data from provided fields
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

        // Auto-complete parent if all siblings are completed
        if (todo.status === 'completed') {
          await this.autoCompleteParentIfAllChildrenComplete(
            sessionId,
            todo.id,
          );
        }
      } else if (operation === 'replace_all') {
        // REPLACE_ALL: Create new todos (all existing ones were already deleted)
        if (!todo.content) {
          throw new Error(
            `Content required for new todo ${todo.id}. Provide content when creating a new todo.`,
          );
        }
        if (!todo.status) {
          throw new Error(
            `Status required for new todo ${todo.id}. Provide status when creating a new todo.`,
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
   * Auto-complete parent todo if all its children are completed
   * Recursively checks up the hierarchy
   * @param sessionId Session ID
   * @param childTodoId Child todo ID that was just completed
   */
  private async autoCompleteParentIfAllChildrenComplete(
    sessionId: string,
    childTodoId: string,
  ): Promise<void> {
    const parentId = this.deriveParentId(childTodoId);
    if (!parentId) {
      // No parent, nothing to do
      this.logger.debug(
        `[AutoComplete] Todo ${childTodoId} has no parent - skipping auto-completion`,
      );
      return;
    }

    this.logger.debug(
      `[AutoComplete] Checking if parent ${parentId} should be auto-completed after child ${childTodoId} completed`,
    );

    // Get all todos for the session
    const allTodos = await this.repository.findBySession(sessionId);

    // Find the parent todo
    const parentTodo = allTodos.find((t) => t.todo_id === parentId);
    if (!parentTodo) {
      this.logger.warn(
        `[AutoComplete] Parent todo ${parentId} not found for child ${childTodoId}`,
      );
      return;
    }

    // If parent is already completed, skip
    if (parentTodo.status === TodoStatus.COMPLETED) {
      this.logger.debug(
        `[AutoComplete] Parent ${parentId} already completed - skipping`,
      );
      return;
    }

    // Find all direct children of this parent
    const siblings = allTodos.filter((t) => t.parent_id === parentId);

    this.logger.debug(
      `[AutoComplete] Parent ${parentId} has ${siblings.length} children`,
    );

    // Log each sibling's status
    siblings.forEach((sibling) => {
      this.logger.debug(
        `[AutoComplete]   - Child ${sibling.todo_id}: ${sibling.status}`,
      );
    });

    // Check if all siblings are completed
    const allSiblingsCompleted = siblings.every(
      (sibling) => sibling.status === TodoStatus.COMPLETED,
    );

    if (allSiblingsCompleted && siblings.length > 0) {
      // Auto-complete the parent
      this.logger.log(
        `[AutoComplete] ✓ All children of ${parentId} are completed - auto-completing parent`,
      );

      await this.repository.update(sessionId, parentId, {
        status: TodoStatus.COMPLETED,
      });

      this.logger.log(
        `[AutoComplete] ✓ Successfully auto-completed parent todo ${parentId}`,
      );

      // Recursively check if the parent's parent should also be completed
      await this.autoCompleteParentIfAllChildrenComplete(sessionId, parentId);
    } else {
      this.logger.debug(
        `[AutoComplete] Parent ${parentId} NOT auto-completed - allSiblingsCompleted: ${allSiblingsCompleted}, siblings.length: ${siblings.length}`,
      );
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
