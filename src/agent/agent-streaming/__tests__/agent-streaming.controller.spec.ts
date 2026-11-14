import { Test } from '@nestjs/testing';
import { ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { AgentStreamingController } from '../agent-streaming.controller';
import { AgentStreamingService } from '../agent-streaming.service';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import { ChatService } from '../../../chat/chat.service';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { ContentFactory } from '../../services/content-factory.service';
import { AgentBillingService } from '../../services/agent-billing.service';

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
    cancelTask: jest.fn(),
    issueStreamTicket: jest.fn(),
    createTask: jest.fn(),
    updateTaskStatus: jest.fn(),
    deleteTask: jest.fn(),
    // The agent run starts in the background; with no task it stops at once
    getTask: jest.fn(),
  };
  const agentStreamingService = {
    handleChatAttachment: jest.fn(),
    executeAndStream: jest.fn(),
  };
  const llmProxy = {
    getChatModel: jest.fn(),
    getModelMetadata: jest.fn(),
    getProviderName: jest.fn(),
  };
  const contentFactory = { createContent: jest.fn() };
  const agentBilling = {
    estimateInvocationCost: jest.fn(),
    checkBalanceBeforeInvocation: jest.fn(),
  };
  const checkpointer = { getTuple: jest.fn() };
  const checkpointerService = {
    getCheckpointer: jest.fn().mockResolvedValue(checkpointer),
    pruneThread: jest.fn(),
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
        { provide: AgentStreamingService, useValue: agentStreamingService },
        {
          provide: LangGraphCheckpointerService,
          useValue: checkpointerService,
        },
        { provide: LlmProxyService, useValue: llmProxy },
        { provide: ContentFactory, useValue: contentFactory },
        { provide: AgentBillingService, useValue: agentBilling },
      ],
    })
      .useMocker(() => ({}))
      .compile();

    controller = module.get(AgentStreamingController);
    taskManagementService.createTask.mockResolvedValue({ taskId: 'task-1' });
    taskManagementService.updateTaskStatus.mockResolvedValue(undefined);
    chatService.addMessage.mockResolvedValue({ success: true });
    prisma.chatHistory.findFirst.mockResolvedValue(null);
    checkpointer.getTuple.mockResolvedValue(undefined);
    agentStreamingService.handleChatAttachment.mockImplementation(
      (file: Express.Multer.File) =>
        Promise.resolve({
          type: file.mimetype.startsWith('image/') ? 'image' : 'pdf',
          filename: file.originalname,
          mimeType: file.mimetype,
          storageKey: `chat-attachments/u/s/m/${file.originalname}`,
          size: file.size,
        }),
    );
  });

  const upload = (name: string, mimetype = 'image/png', size = 1024) =>
    ({
      originalname: name,
      mimetype,
      size,
      buffer: Buffer.from(name),
    }) as Express.Multer.File;

  describe('createTask', () => {
    describe('attachments', () => {
      beforeEach(() => {
        prisma.chatSession.findUnique.mockResolvedValue({
          id: SESSION_ID,
          auth0_user_id: CALLER,
          active_context: null,
          active_context_updated_at: null,
        });
      });

      it('stores every file of `files` as an attachment of the message', async () => {
        await controller.createTask(
          request(CALLER),
          { ...invoke },
          { files: [upload('a.png'), upload('b.jpg', 'image/jpeg')] },
        );

        const stored = [
          expect.objectContaining({ filename: 'a.png', type: 'image' }),
          expect.objectContaining({ filename: 'b.jpg', type: 'image' }),
        ];
        expect(chatService.addMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            metadata: { attachment: stored[0], attachments: stored },
          }),
        );
      });

      it('keeps a single `file` as the attachment, also listed in attachments', async () => {
        await controller.createTask(
          request(CALLER),
          { ...invoke },
          { file: [upload('cv.pdf', 'application/pdf')] },
        );

        const stored = expect.objectContaining({
          filename: 'cv.pdf',
          type: 'pdf',
        });
        expect(chatService.addMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            metadata: { attachment: stored, attachments: [stored] },
          }),
        );
      });

      it('stores no attachment for a message without files', async () => {
        await controller.createTask(request(CALLER), { ...invoke });

        expect(
          agentStreamingService.handleChatAttachment,
        ).not.toHaveBeenCalled();
        expect(chatService.addMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            metadata: { attachment: null, attachments: [] },
          }),
        );
      });

      it('is a 400 for more than 3 files in total, before anything is written', async () => {
        const error = await controller
          .createTask(
            request(CALLER),
            { ...invoke },
            {
              file: [upload('a.png')],
              files: [upload('b.png'), upload('c.png'), upload('d.png')],
            },
          )
          .catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(
          HttpStatus.BAD_REQUEST,
        );
        expect(
          agentStreamingService.handleChatAttachment,
        ).not.toHaveBeenCalled();
        expect(chatService.addMessage).not.toHaveBeenCalled();
        expect(taskManagementService.createTask).not.toHaveBeenCalled();
      });

      it.each([
        ['an unsupported type', upload('x.txt', 'text/plain')],
        [
          'a file over 5MB',
          upload('big.png', 'image/png', 5 * 1024 * 1024 + 1),
        ],
      ])('is a 400 for %s among the files', async (_what, bad) => {
        const error = await controller
          .createTask(
            request(CALLER),
            { ...invoke },
            { files: [upload('a.png'), bad] },
          )
          .catch((thrown: unknown) => thrown);

        expect((error as HttpException).getStatus()).toBe(
          HttpStatus.BAD_REQUEST,
        );
        expect(chatService.addMessage).not.toHaveBeenCalled();
      });
    });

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

    describe('a chat that already has a run', () => {
      const CONFLICT = {
        message: 'Curri is still working on this chat.',
        code: 'CHAT_RUN_ACTIVE',
      };

      beforeEach(() => {
        prisma.chatSession.findUnique.mockResolvedValue({
          id: SESSION_ID,
          auth0_user_id: CALLER,
          active_context: { cvId: 'cv-old' },
          active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
        });
      });

      it('is a 409 CHAT_RUN_ACTIVE that saves no message, file or context', async () => {
        taskManagementService.createTask.mockRejectedValue(
          new ConflictException(CONFLICT),
        );

        const error = await controller
          .createTask(
            request(CALLER),
            { ...invoke },
            { files: [upload('a.png')] },
          )
          .catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).getResponse()).toEqual(CONFLICT);
        expect(chatService.addMessage).not.toHaveBeenCalled();
        expect(
          agentStreamingService.handleChatAttachment,
        ).not.toHaveBeenCalled();
        expect(prisma.chatSession.update).not.toHaveBeenCalled();
      });

      it('marks the task failed and removes it when the message cannot be saved', async () => {
        chatService.addMessage.mockRejectedValue(new Error('database down'));

        await expect(
          controller.createTask(request(CALLER), { ...invoke }),
        ).rejects.toThrow('database down');

        expect(taskManagementService.updateTaskStatus).toHaveBeenCalledWith(
          'task-1',
          'failed',
        );
        expect(taskManagementService.deleteTask).toHaveBeenCalledWith('task-1');
      });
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
        config: { configurable: { thread_id: `curri:${SESSION_ID}` } },
        checkpoint: { id: 'checkpoint-1' },
      });

      const error = await controller
        .createTask(request(CALLER), { ...invoke })
        .catch((thrown: unknown) => thrown);

      expect(checkpointer.getTuple).toHaveBeenCalledWith({
        configurable: { thread_id: `curri:${SESSION_ID}` },
      });
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).message).toBe('Session not found');
      expect(prisma.chatSession.create).not.toHaveBeenCalled();
      expect(chatService.addMessage).not.toHaveBeenCalled();
      expect(taskManagementService.createTask).not.toHaveBeenCalled();
    });

    it('adds a list of context items to the context of the session, with the single fields set from the list', async () => {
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
              { type: 'cv', cvId: 'cv-old' },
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

    it('keeps the CV of the chat when a follow-up adds a job chip', async () => {
      const cv = { type: 'cv', cvId: 'cv-1', cvName: 'Backend CV' };
      const job = {
        type: 'job',
        postingId: 'posting-1',
        jobTitle: 'Platform Engineer',
        companyName: 'Acme',
      };
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: CALLER,
        active_context: {
          cvId: 'cv-1',
          cvName: 'Backend CV',
          items: [cv],
        },
        active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
      });

      await controller.createTask(request(CALLER), {
        ...invoke,
        context: JSON.stringify({ items: [job] }),
      });

      expect(prisma.chatSession.update).toHaveBeenCalledWith({
        where: { id: SESSION_ID, auth0_user_id: CALLER },
        data: {
          active_context: {
            cvId: 'cv-1',
            cvName: 'Backend CV',
            jobTitle: 'Platform Engineer',
            companyName: 'Acme',
            items: [cv, job],
          },
          active_context_updated_at: expect.any(Date),
        },
      });
    });

    it('does not rewrite the context when a message repeats the latest item', async () => {
      const cv = { type: 'cv', cvId: 'cv-1', cvName: 'Backend CV' };
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: CALLER,
        active_context: { cvId: 'cv-1', cvName: 'Backend CV', items: [cv] },
        active_context_updated_at: new Date('2026-10-01T00:00:00Z'),
      });

      await controller.createTask(request(CALLER), {
        ...invoke,
        context: JSON.stringify({ items: [cv] }),
      });

      expect(prisma.chatSession.update).not.toHaveBeenCalled();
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

    it('looks for the context flag only among the rows that can carry it, and reads their id alone', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: SESSION_ID,
        auth0_user_id: CALLER,
        active_context: null,
        active_context_updated_at: null,
      });
      prisma.chatHistory.findFirst.mockResolvedValue({ id: 'row-1' });

      await controller.createTask(request(CALLER), { ...invoke });

      expect(prisma.chatHistory.findFirst).toHaveBeenCalledWith({
        where: {
          session_id: SESSION_ID,
          role: { in: ['AGENT', 'TOOL_CALL', 'SYSTEM'] },
          metadata: { path: ['contextChangeEvent'], equals: true },
        },
        select: { id: true },
      });
    });

    it('does not log the text of the message or the context', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(null);

      await controller.createTask(request(CALLER), {
        ...invoke,
        user_message: 'my secret words',
        context: JSON.stringify({ cvId: 'cv-secret-name' }),
      });

      const logged = [logger.log, logger.debug]
        .flatMap((fn) => fn.mock.calls.map((call) => String(call[0])))
        .join(' ');
      expect(logged).not.toContain('my secret words');
      expect(logged).not.toContain('cv-secret-name');
    });
  });

  describe('getAttachmentUrl', () => {
    it('is a 400 when the key is missing', async () => {
      const error = await controller
        .getAttachmentUrl(request(CALLER), undefined as unknown as string)
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
    });
  });

  describe('when a run ends', () => {
    const THREAD = `curri:${SESSION_ID}`;
    const subscriber = { next: jest.fn(), error: jest.fn() };
    const run = () =>
      (
        controller as unknown as {
          executeAgent: (
            auth0UserId: string,
            dto: typeof invoke,
            taskId: string,
          ) => Promise<void>;
        }
      ).executeAgent(CALLER, invoke, 'task-1');

    beforeEach(() => {
      taskManagementService.getTask.mockReturnValue({
        stream: subscriber,
        abortController: new AbortController(),
      });
      llmProxy.getChatModel.mockReturnValue({ modelName: 'model-1' });
      llmProxy.getModelMetadata.mockReturnValue({ supportsMedia: true });
      llmProxy.getProviderName.mockReturnValue('provider-1');
      contentFactory.createContent.mockResolvedValue('Tailor my CV');
      agentBilling.estimateInvocationCost.mockReturnValue({
        toNumber: () => 1,
      });
      agentBilling.checkBalanceBeforeInvocation.mockResolvedValue(undefined);
      agentStreamingService.executeAndStream.mockResolvedValue(undefined);
      checkpointerService.pruneThread.mockReset();
      checkpointerService.pruneThread.mockResolvedValue(undefined);
      logger.error.mockClear();
      taskManagementService.updateTaskStatus.mockClear();
    });

    it('prunes the thread of the chat once, after the end status', async () => {
      await run();

      expect(taskManagementService.updateTaskStatus).toHaveBeenLastCalledWith(
        'task-1',
        'completed',
      );
      expect(checkpointerService.pruneThread).toHaveBeenCalledTimes(1);
      expect(checkpointerService.pruneThread).toHaveBeenCalledWith(THREAD);
      expect(
        taskManagementService.updateTaskStatus.mock.invocationCallOrder[1],
      ).toBeLessThan(
        checkpointerService.pruneThread.mock.invocationCallOrder[0],
      );
    });

    it('prunes the thread once when the run failed', async () => {
      agentStreamingService.executeAndStream.mockRejectedValue(
        new Error('stream broke'),
      );

      await run();

      expect(taskManagementService.updateTaskStatus).toHaveBeenLastCalledWith(
        'task-1',
        'failed',
      );
      expect(checkpointerService.pruneThread).toHaveBeenCalledTimes(1);
      expect(checkpointerService.pruneThread).toHaveBeenCalledWith(THREAD);
    });

    it('prunes the thread once when the run was stopped', async () => {
      const abortController = new AbortController();
      taskManagementService.getTask.mockReturnValue({
        stream: subscriber,
        abortController,
      });
      agentStreamingService.executeAndStream.mockImplementation(() => {
        abortController.abort('USER_CANCELLED');
        return Promise.resolve();
      });

      await run();

      expect(checkpointerService.pruneThread).toHaveBeenCalledTimes(1);
      expect(checkpointerService.pruneThread).toHaveBeenCalledWith(THREAD);
    });

    it('ends the row as failed when the run stopped itself for lack of funds', async () => {
      const abortController = new AbortController();
      taskManagementService.getTask.mockReturnValue({
        stream: subscriber,
        abortController,
      });
      agentStreamingService.executeAndStream.mockImplementation(() => {
        abortController.abort('INSUFFICIENT_FUNDS');
        return Promise.resolve();
      });

      await run();

      expect(taskManagementService.updateTaskStatus).toHaveBeenLastCalledWith(
        'task-1',
        'failed',
      );
    });

    it('writes no end status of its own when the user stopped the run', async () => {
      const abortController = new AbortController();
      taskManagementService.getTask.mockReturnValue({
        stream: subscriber,
        abortController,
      });
      agentStreamingService.executeAndStream.mockImplementation(() => {
        abortController.abort('USER_CANCELLED');
        return Promise.resolve();
      });

      await run();

      expect(taskManagementService.updateTaskStatus).toHaveBeenCalledTimes(1);
      expect(taskManagementService.updateTaskStatus).toHaveBeenCalledWith(
        'task-1',
        'running',
      );
    });

    it('prunes nothing when the run never started', async () => {
      contentFactory.createContent.mockRejectedValue(new Error('bad file'));

      await run();

      expect(agentStreamingService.executeAndStream).not.toHaveBeenCalled();
      expect(checkpointerService.pruneThread).not.toHaveBeenCalled();
    });

    it('logs a pruning failure with the thread id, and the run still ends', async () => {
      checkpointerService.pruneThread.mockRejectedValue(new Error('pool gone'));

      await expect(run()).resolves.toBeUndefined();
      await new Promise((resolve) => setImmediate(resolve));

      expect(taskManagementService.updateTaskStatus).toHaveBeenLastCalledWith(
        'task-1',
        'completed',
      );
      expect(taskManagementService.deleteTask).toHaveBeenCalledWith('task-1');
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(THREAD),
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('pool gone'),
      );
    });

    it('does not wait for the pruning to end the run', async () => {
      checkpointerService.pruneThread.mockReturnValue(
        new Promise(() => undefined),
      );

      await expect(run()).resolves.toBeUndefined();
    });
  });

  describe('cancelTask and issueStreamTicket', () => {
    it('cancels as the caller, so another user cannot stop the task', async () => {
      taskManagementService.cancelTask.mockResolvedValue(undefined);

      const result = await controller.cancelTask(request(CALLER), 'task-1');

      expect(taskManagementService.cancelTask).toHaveBeenCalledWith(
        'task-1',
        CALLER,
      );
      expect(result).toEqual({ status: 'Cancellation requested' });
    });

    it('issues a stream ticket as the caller and returns it', async () => {
      taskManagementService.issueStreamTicket.mockResolvedValue('abc');

      const result = await controller.issueStreamTicket(
        request(CALLER),
        'task-1',
      );

      expect(taskManagementService.issueStreamTicket).toHaveBeenCalledWith(
        'task-1',
        CALLER,
      );
      expect(result).toEqual({ ticket: 'abc' });
    });

    it('is a 401 without a user, for both', async () => {
      const anonymous = { body: {} } as never;

      await expect(
        controller.cancelTask(anonymous, 'task-1'),
      ).rejects.toBeInstanceOf(HttpException);
      await expect(
        controller.issueStreamTicket(anonymous, 'task-1'),
      ).rejects.toBeInstanceOf(HttpException);
      expect(taskManagementService.cancelTask).not.toHaveBeenCalled();
      expect(taskManagementService.issueStreamTicket).not.toHaveBeenCalled();
    });
  });
});
