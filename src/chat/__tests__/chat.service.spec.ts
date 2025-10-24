import { Test, TestingModule } from '@nestjs/testing';
import { ChatService } from '../chat.service';
import { PrismaService } from 'src/database/prisma.service';
import { LoggerService } from 'src/logger/logger.service';
import { LangGraphCheckpointerService } from 'src/agent/services/langgraph-checkpointer.service';
import { ChatRole } from '@prisma/client';

describe('ChatService - Summarization Extensions', () => {
  let service: ChatService;
  let prismaService: {
    chatSession: {
      create: jest.Mock;
      update: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
    };
    chatHistory: {
      create: jest.Mock;
      findMany: jest.Mock;
    };
  };
  let loggerService: jest.Mocked<LoggerService>;
  let checkpointerService: {
    getCheckpointer: jest.Mock;
  };

  const mockUserId = 'user-123';
  const mockParentSessionId = 'parent-session-456';
  const mockChildSessionId = 'child-session-789';
  const mockSummary = 'This is a summary of the conversation';

  beforeEach(async () => {
    const mockPrismaService = {
      chatSession: {
        create: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      chatHistory: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
    };

    const mockLoggerService = {
      setPath: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
    };

    const mockCheckpointer = {
      put: jest.fn().mockResolvedValue(undefined),
    };

    const mockCheckpointerService = {
      getCheckpointer: jest.fn().mockResolvedValue(mockCheckpointer),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: LoggerService, useValue: mockLoggerService },
        {
          provide: LangGraphCheckpointerService,
          useValue: mockCheckpointerService,
        },
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
    prismaService = module.get(PrismaService);
    loggerService = module.get(LoggerService);
    checkpointerService = module.get(LangGraphCheckpointerService);
  });

  describe('createChildSession', () => {
    it('should create child session with parent_session_id', async () => {
      const mockChildSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockUpdatedParent = {
        ...mockChildSession,
        id: mockParentSessionId,
        parent_session_id: null,
        summarized_at: new Date(),
      };

      prismaService.chatSession.create.mockResolvedValue(mockChildSession);
      prismaService.chatHistory.create.mockResolvedValue({} as never);
      prismaService.chatSession.update.mockResolvedValue(mockUpdatedParent);

      const result = await service.createChildSession(
        mockUserId,
        mockParentSessionId,
        mockSummary,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.id).toBe(mockChildSessionId);
        expect(result.data.parent_session_id).toBe(mockParentSessionId);
      }

      expect(prismaService.chatSession.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: mockUserId,
          parent_session_id: mockParentSessionId,
        },
      });
    });

    it('should add summary as SYSTEM message in child session', async () => {
      const mockChildSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockUpdatedParent = {
        ...mockChildSession,
        id: mockParentSessionId,
        parent_session_id: null,
        summarized_at: new Date(),
      };

      prismaService.chatSession.create.mockResolvedValue(mockChildSession);
      prismaService.chatHistory.create.mockResolvedValue({} as never);
      prismaService.chatSession.update.mockResolvedValue(mockUpdatedParent);

      await service.createChildSession(
        mockUserId,
        mockParentSessionId,
        mockSummary,
      );

      expect(prismaService.chatHistory.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: mockUserId,
          session_id: mockChildSessionId,
          role: ChatRole.SYSTEM,
          content: mockSummary,
          agent_type: 'summarizer',
        },
      });
    });

    it('should mark parent session as summarized', async () => {
      const mockChildSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockUpdatedParent = {
        ...mockChildSession,
        id: mockParentSessionId,
        parent_session_id: null,
        summarized_at: new Date(),
      };

      prismaService.chatSession.create.mockResolvedValue(mockChildSession);
      prismaService.chatHistory.create.mockResolvedValue({} as never);
      prismaService.chatSession.update.mockResolvedValue(mockUpdatedParent);

      await service.createChildSession(
        mockUserId,
        mockParentSessionId,
        mockSummary,
      );

      expect(prismaService.chatSession.update).toHaveBeenCalledWith({
        where: {
          id: mockParentSessionId,
          auth0_user_id: mockUserId,
        },
        data: {
          summarized_at: expect.any(Date),
        },
      });
    });

    it('should seed checkpointer with summary message', async () => {
      const mockChildSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockUpdatedParent = {
        ...mockChildSession,
        id: mockParentSessionId,
        parent_session_id: null,
        summarized_at: new Date(),
      };

      prismaService.chatSession.create.mockResolvedValue(mockChildSession);
      prismaService.chatHistory.create.mockResolvedValue({} as never);
      prismaService.chatSession.update.mockResolvedValue(mockUpdatedParent);

      await service.createChildSession(
        mockUserId,
        mockParentSessionId,
        mockSummary,
      );

      const mockCheckpointer = await checkpointerService.getCheckpointer();
      expect(mockCheckpointer.put).toHaveBeenCalledWith(
        {
          configurable: {
            thread_id: mockChildSessionId,
          },
        },
        expect.objectContaining({
          v: 1,
          channel_values: {
            messages: expect.arrayContaining([
              expect.objectContaining({
                content: mockSummary,
              }),
            ]),
          },
        }),
        expect.objectContaining({
          source: 'input',
          step: 0,
        }),
        expect.any(Object),
      );
    });
  });

  describe('getMessagesWithParent', () => {
    it('should return messages from both parent and child sessions', async () => {
      const mockSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockParentMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockParentSessionId,
          role: ChatRole.USER,
          content: 'Parent message 1',
          timestamp: new Date('2024-01-01'),
          agent_type: null,
          metadata: {},
          created_at: new Date('2024-01-01'),
        },
      ];

      const mockChildMessages = [
        {
          id: '2',
          auth0_user_id: mockUserId,
          session_id: mockChildSessionId,
          role: ChatRole.SYSTEM,
          content: mockSummary,
          timestamp: new Date('2024-01-02'),
          agent_type: 'summarizer',
          metadata: {},
          created_at: new Date('2024-01-02'),
        },
      ];

      prismaService.chatSession.findUnique.mockResolvedValue(mockSession);
      prismaService.chatHistory.findMany
        .mockResolvedValueOnce(mockParentMessages)
        .mockResolvedValueOnce(mockChildMessages);

      const result = await service.getMessagesWithParent(
        mockUserId,
        mockChildSessionId,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveLength(2);
        expect(result.data[0].session_id).toBe(mockParentSessionId);
        expect(result.data[1].session_id).toBe(mockChildSessionId);
      }
    });

    it('should return only current session messages if no parent', async () => {
      const mockSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: null,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockChildSessionId,
          role: ChatRole.USER,
          content: 'Message 1',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
        },
      ];

      prismaService.chatSession.findUnique.mockResolvedValue(mockSession);
      prismaService.chatHistory.findMany.mockResolvedValue(mockMessages);

      const result = await service.getMessagesWithParent(
        mockUserId,
        mockChildSessionId,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveLength(1);
        expect(result.data[0].session_id).toBe(mockChildSessionId);
      }
    });
  });

  describe('getMostRecentSessionId', () => {
    it('should return the same session ID if no children exist', async () => {
      const mockSession = {
        id: mockParentSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: null,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      prismaService.chatSession.findUnique.mockResolvedValue(mockSession);
      prismaService.chatSession.findFirst.mockResolvedValue(null);

      const result = await service.getMostRecentSessionId(
        mockUserId,
        mockParentSessionId,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe(mockParentSessionId);
      }
    });

    it('should return child session ID if one exists', async () => {
      const mockParentSession = {
        id: mockParentSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: null,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockChildSession = {
        id: mockChildSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      prismaService.chatSession.findUnique.mockResolvedValue(mockParentSession);
      prismaService.chatSession.findFirst
        .mockResolvedValueOnce(mockChildSession)
        .mockResolvedValueOnce(null);

      const result = await service.getMostRecentSessionId(
        mockUserId,
        mockParentSessionId,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe(mockChildSessionId);
      }
    });

    it('should recursively find the most recent child session', async () => {
      const mockParentSession = {
        id: mockParentSessionId,
        auth0_user_id: mockUserId,
        parent_session_id: null,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockChild1 = {
        id: 'child-1',
        auth0_user_id: mockUserId,
        parent_session_id: mockParentSessionId,
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      const mockChild2 = {
        id: 'child-2',
        auth0_user_id: mockUserId,
        parent_session_id: 'child-1',
        title: null,
        summarized_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        graph_state_thread_id: null,
        graph_state_auth0_user_id: null,
      };

      prismaService.chatSession.findUnique.mockResolvedValue(mockParentSession);
      prismaService.chatSession.findFirst
        .mockResolvedValueOnce(mockChild1)
        .mockResolvedValueOnce(mockChild2)
        .mockResolvedValueOnce(null);

      const result = await service.getMostRecentSessionId(
        mockUserId,
        mockParentSessionId,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe('child-2');
      }
    });
  });
});
