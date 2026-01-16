import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Todo, TodoStatus, Prisma } from '@prisma/client';
import { LoggerService } from '../../logger/logger.service';

export interface CreateTodoDto {
  sessionId: string;
  todoId: string;
  content: string;
  status: TodoStatus;
  owner?: string | null;
  details?: string | null;
  parentId?: string | null;
  depth: number;
}

export interface UpdateTodoDto {
  content?: string;
  status?: TodoStatus;
  owner?: string;
  details?: string;
}

@Injectable()
export class TodoRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Create a new todo (idempotent - will update if already exists)
   * @param data Todo creation data
   * @returns Created or updated todo
   */
  async create(data: CreateTodoDto): Promise<Todo> {
    this.logger.debug(
      `Creating/updating todo with todoId: ${data.todoId} for session: ${data.sessionId}`,
    );
    try {
      const todo = await this.prisma.todo.upsert({
        where: {
          session_id_todo_id: {
            session_id: data.sessionId,
            todo_id: data.todoId,
          },
        },
        create: {
          session_id: data.sessionId,
          todo_id: data.todoId,
          content: data.content,
          status: data.status,
          owner: data.owner,
          details: data.details,
          parent_id: data.parentId,
          depth: data.depth,
        },
        update: {
          content: data.content,
          status: data.status,
          owner: data.owner,
          details: data.details,
          parent_id: data.parentId,
          depth: data.depth,
        },
      });

      this.logger.debug(
        `Successfully created/updated todo with id: ${todo.id}, todoId: ${todo.todo_id}`,
      );
      return todo;
    } catch (error) {
      this.logger.error(
        `Error creating/updating todo with todoId ${data.todoId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Update an existing todo
   * @param sessionId Session ID
   * @param todoId Hierarchical todo ID
   * @param data Update data
   * @returns Updated todo
   */
  async update(
    sessionId: string,
    todoId: string,
    data: UpdateTodoDto,
  ): Promise<Todo> {
    this.logger.debug(`Updating todo ${todoId} for session: ${sessionId}`);
    try {
      const todo = await this.prisma.todo.update({
        where: {
          session_id_todo_id: {
            session_id: sessionId,
            todo_id: todoId,
          },
        },
        data: {
          ...(data.content !== undefined && { content: data.content }),
          ...(data.status !== undefined && { status: data.status }),
          ...(data.owner !== undefined && { owner: data.owner }),
          ...(data.details !== undefined && { details: data.details }),
        },
      });

      this.logger.debug(
        `Successfully updated todo ${todoId} with id: ${todo.id}`,
      );
      return todo;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        this.logger.warn(
          `Todo not found with todoId: ${todoId} for session: ${sessionId}`,
        );
      }
      this.logger.error(
        `Error updating todo ${todoId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Find all todos for a session
   * @param sessionId Session ID
   * @returns Array of todos ordered by hierarchical todo_id
   */
  async findBySession(sessionId: string): Promise<Todo[]> {
    this.logger.debug(`Finding todos for session: ${sessionId}`);
    try {
      const todos = await this.prisma.todo.findMany({
        where: {
          session_id: sessionId,
        },
        orderBy: {
          todo_id: 'asc',
        },
      });

      this.logger.debug(
        `Found ${todos.length} todos for session: ${sessionId}`,
      );
      return todos;
    } catch (error) {
      this.logger.error(
        `Error finding todos for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Find a specific todo by session and todo ID
   * @param sessionId Session ID
   * @param todoId Hierarchical todo ID
   * @returns Todo if found, null otherwise
   */
  async findBySessionAndTodoId(
    sessionId: string,
    todoId: string,
  ): Promise<Todo | null> {
    this.logger.debug(`Finding todo ${todoId} for session: ${sessionId}`);
    try {
      const todo = await this.prisma.todo.findUnique({
        where: {
          session_id_todo_id: {
            session_id: sessionId,
            todo_id: todoId,
          },
        },
      });

      if (todo) {
        this.logger.debug(`Found todo ${todoId} with id: ${todo.id}`);
      } else {
        this.logger.debug(`Todo ${todoId} not found for session: ${sessionId}`);
      }
      return todo;
    } catch (error) {
      this.logger.error(
        `Error finding todo ${todoId} for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Delete all todos for a session
   * @param sessionId Session ID
   */
  async deleteBySession(sessionId: string): Promise<void> {
    this.logger.debug(`Deleting all todos for session: ${sessionId}`);
    try {
      const result = await this.prisma.todo.deleteMany({
        where: {
          session_id: sessionId,
        },
      });

      this.logger.debug(
        `Deleted ${result.count} todos for session: ${sessionId}`,
      );
    } catch (error) {
      this.logger.error(
        `Error deleting todos for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Delete specific todos by their todo IDs
   * @param sessionId Session ID
   * @param todoIds Array of hierarchical todo IDs to delete
   */
  async deleteMany(sessionId: string, todoIds: string[]): Promise<void> {
    this.logger.debug(
      `Deleting ${todoIds.length} todos for session: ${sessionId}`,
    );
    try {
      const result = await this.prisma.todo.deleteMany({
        where: {
          session_id: sessionId,
          todo_id: {
            in: todoIds,
          },
        },
      });

      this.logger.debug(
        `Deleted ${result.count} todos for session: ${sessionId}`,
      );
    } catch (error) {
      this.logger.error(
        `Error deleting specific todos for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
