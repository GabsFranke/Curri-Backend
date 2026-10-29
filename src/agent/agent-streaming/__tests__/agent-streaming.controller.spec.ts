import { Test } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { AgentStreamingController } from '../agent-streaming.controller';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import { ChatService } from '../../../chat/chat.service';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';

describe('AgentStreamingController', () => {
  const CALLER = 'auth0|caller';
  const OTHER_USER = 'auth0|other';
  const SESSION_ID = 'session-1';

  const prisma = {
    chatSession: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    chatHistory: { findFirst: jest.fn() },
  };
  const chatService = { addMessage: jest.fn() };
  const taskManagementService = {
    getActiveTaskForSession: jest.fn(),
    injectUserFeedback: jest.fn(),
    createTask: jest.fn(),
    // The agent run starts in the background; with no task it stops at once
    getTask: jest.fn(),
  };
  const checkpointer = { getTuple: jest.fn() };
  const checkpointerService = {
    getCheckpointer: jest.fn().mockResolvedValue(checkpointer),
  };
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  let controller: AgentStreamingController;

  const request = (auth0UserId: string) =>
    ({
      user: { auth0_user_id: auth0UserId },
      body: {},
    }) as unknown as Parameters<AgentStreamingController['createTask']>[0];
  const invoke = {
    target_agent_id: 'supervisor',
    session_id: SESSION_ID,
    user_message: 'Tailor my CV',
    context: { cvId: 'cv-caller' },
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [AgentStreamingController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: ChatService, useValue: chatService },
        { provide: TaskManagementService, useValue: taskManagementService },
        { provide: LoggerService, useValue: logger },
        {
          provide: LangGraphCheckpointerService,
          useValue: checkpointerService,
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();

    controller = module.get(AgentStreamingController);
    taskManagementService.getActiveTaskForSession.mockResolvedValue(null);
    taskManagementService.createTask.mockResolvedValue({ taskId: 'task-1' });
    chatService.addMessage.mockResolvedValue({ success: true });
    prisma.chatHistory.findFirst.mockResolvedValue(null);
    checkpointer.getTuple.mockResolvedValue(undefined);
  });

  describe('createTask', () => {
    it("is a 404 for another user's session and leaves it untouched", async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: OTHER_USER,
        active_context: { cvId: 'cv-other' },
        active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
      });

      const error = await controller
        .createTask(request(CALLER), { ...invoke })
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).message).toBe('Session not found');
      expect(prisma.chatSession.update).not.toHaveBeenCalled();
      expect(prisma.chatSession.create).not.toHaveBeenCalled();
      expect(prisma.chatHistory.findFirst).not.toHaveBeenCalled();
      expect(chatService.addMessage).not.toHaveBeenCalled();
      expect(taskManagementService.createTask).not.toHaveBeenCalled();
    });

    it("updates the caller's own session context and starts the task", async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: CALLER,
        active_context: { cvId: 'cv-old' },
        active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
      });

      const result = await controller.createTask(request(CALLER), {
        ...invoke,
      });

      expect(result).toEqual({ taskId: 'task-1' });
      expect(checkpointer.getTuple).not.toHaveBeenCalled();
      expect(prisma.chatSession.update).toHaveBeenCalledWith({
        where: { id: SESSION_ID, auth0_user_id: CALLER },
        data: {
          active_context: { cvId: 'cv-caller' },
          active_context_updated_at: expect.any(Date),
        },
      });
      expect(chatService.addMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          auth0_user_id: CALLER,
          session_id: SESSION_ID,
        }),
      );
    });

    it('creates a session the caller names for the first time', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(null);

      await controller.createTask(request(CALLER), { ...invoke });

      expect(prisma.chatSession.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id: SESSION_ID,
          auth0_user_id: CALLER,
        }),
      });
    });

    it('is a 404 for a session with a saved conversation but no session row', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(null);
      checkpointer.getTuple.mockResolvedValue({
        config: { configurable: { thread_id: SESSION_ID } },
        checkpoint: { id: 'checkpoint-1' },
      });

      const error = await controller
        .createTask(request(CALLER), { ...invoke })
        .catch((thrown: unknown) => thrown);

      expect(checkpointer.getTuple).toHaveBeenCalledWith({
        configurable: { thread_id: SESSION_ID },
      });
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).message).toBe('Session not found');
      expect(prisma.chatSession.create).not.toHaveBeenCalled();
      expect(chatService.addMessage).not.toHaveBeenCalled();
      expect(taskManagementService.createTask).not.toHaveBeenCalled();
    });

    it('stores a list of context items with the single fields set from it', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: CALLER,
        active_context: { cvId: 'cv-old' },
        active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
      });
      const items = [
        { type: 'cv', cvId: 'cv-1', cvName: 'Backend CV', status: 'ready' },
        {
          type: 'line',
          cvId: 'cv-1',
          cvName: 'Backend CV',
          lineText: 'Led a team',
        },
      ];

      await controller.createTask(request(CALLER), {
        ...invoke,
        // FormData sends the context as JSON text
        context: JSON.stringify({ items }),
      });

      expect(prisma.chatSession.update).toHaveBeenCalledWith({
        where: { id: SESSION_ID, auth0_user_id: CALLER },
        data: {
          active_context: {
            cvId: 'cv-1',
            cvName: 'Backend CV',
            type: 'line',
            lineText: 'Led a team',
            items: [
              { type: 'cv', cvId: 'cv-1', cvName: 'Backend CV' },
              {
                type: 'line',
                cvId: 'cv-1',
                cvName: 'Backend CV',
                lineText: 'Led a team',
              },
            ],
          },
          active_context_updated_at: expect.any(Date),
        },
      });
    });

    it('keeps the session context when the list is empty', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: CALLER,
        active_context: { cvId: 'cv-old' },
        active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
      });

      await controller.createTask(request(CALLER), {
        ...invoke,
        context: JSON.stringify({ items: [] }),
      });

      expect(prisma.chatSession.update).not.toHaveBeenCalled();
    });

    it.each([
      ['JSON text', JSON.stringify({ items: { type: 'cv' } })],
      ['an object', { items: 'cv-1' }],
    ])(
      'is a 400 for context items that are not a list (%s)',
      async (_, context) => {
        const error = await controller
          .createTask(request(CALLER), { ...invoke, context })
          .catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(
          HttpStatus.BAD_REQUEST,
        );
        expect(prisma.chatSession.findUnique).not.toHaveBeenCalled();
        expect(taskManagementService.createTask).not.toHaveBeenCalled();
      },
    );
  });
});
