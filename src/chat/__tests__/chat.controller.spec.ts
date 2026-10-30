import { Test } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ChatController } from '../chat.controller';
import { ChatService } from '../chat.service';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { TodoService } from '../../task-management/services/todo.service';

describe('ChatController', () => {
  const CALLER = 'auth0|caller';
  const SESSION_ID = 'session-1';

  const prisma = { chatSession: { findUnique: jest.fn() } };
  const todoService = { getTodos: jest.fn() };
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  let controller: ChatController;

  const request = (auth0UserId: string) =>
    ({ user: { auth0_user_id: auth0UserId } }) as unknown as Parameters<
      ChatController['getSessionTodos']
    >[0];

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        { provide: ChatService, useValue: {} },
        { provide: TodoService, useValue: todoService },
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: logger },
      ],
    }).compile();

    controller = module.get(ChatController);
  });

  describe('getSessionTodos', () => {
    it("is a 404 for a missing session or another user's, without reading todos", async () => {
      // The lookup is scoped to the caller, so another user's session is not found
      prisma.chatSession.findUnique.mockResolvedValue(null);

      const error = await controller
        .getSessionTodos(request(CALLER), SESSION_ID)
        .catch((thrown: unknown) => thrown);

      expect(prisma.chatSession.findUnique).toHaveBeenCalledWith({
        where: { id: SESSION_ID, auth0_user_id: CALLER },
        select: { id: true },
      });
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).message).toBe('Session not found');
      expect(todoService.getTodos).not.toHaveBeenCalled();
    });

    it("returns the caller's own session todos", async () => {
      prisma.chatSession.findUnique.mockResolvedValue({ id: SESSION_ID });
      todoService.getTodos.mockResolvedValue([
        {
          todo_id: '1',
          content: 'Review the CV',
          status: 'IN_PROGRESS',
          owner: 'cv_coordinator',
          details: null,
        },
        {
          todo_id: '1.1',
          content: 'Check the summary',
          status: 'PENDING',
          owner: undefined,
          details: 'Keep it short',
        },
      ]);

      const todos = await controller.getSessionTodos(
        request(CALLER),
        SESSION_ID,
      );

      expect(todoService.getTodos).toHaveBeenCalledWith(SESSION_ID);
      expect(todos).toEqual([
        {
          id: '1',
          content: 'Review the CV',
          status: 'in_progress',
          owner: 'cv_coordinator',
          details: null,
        },
        {
          id: '1.1',
          content: 'Check the summary',
          status: 'pending',
          owner: null,
          details: 'Keep it short',
        },
      ]);
    });
  });
});
