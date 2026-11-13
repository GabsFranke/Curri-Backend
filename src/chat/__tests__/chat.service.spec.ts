import { Test, TestingModule } from '@nestjs/testing';
import { ChatService } from '../chat.service';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { NotFoundException } from '@nestjs/common';
import { SessionSummaryDto } from '../dto/session-summary.dto';

describe('ChatService', () => {
  let chatService: ChatService;
  let prismaService: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        {
          provide: PrismaService,
          useValue: {
            chatSession: {
              findMany: jest.fn(),
              findUnique: jest.fn(),
            },
            chatHistory: {
              findMany: jest.fn(),
              groupBy: jest.fn(),
              findFirst: jest.fn(),
            },
          },
        },
        {
          provide: LoggerService,
          useValue: {
            setPath: jest.fn(),
            log: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
            debug: jest.fn(),
          },
        },
      ],
    }).compile();

    chatService = module.get<ChatService>(ChatService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  describe('getSessionsForUser', () => {
    it('should return only root sessions', async () => {
      const auth0_user_id = 'test-user';
      const testDate = new Date();

      // Mock chatHistory.findMany to return distinct session IDs
      (prismaService.chatHistory.findMany as jest.Mock).mockResolvedValue([
        { session_id: 'root1' },
        { session_id: 'child1' },
        { session_id: 'root2' },
      ]);

      // Mock chatSession.findMany to return child sessions
      (prismaService.chatSession.findMany as jest.Mock).mockResolvedValue([
        { id: 'child1' },
      ]);

      // Mock chatHistory.groupBy for root sessions
      (prismaService.chatHistory.groupBy as jest.Mock).mockResolvedValue([
        {
          session_id: 'root1',
          _max: { timestamp: testDate },
          _count: { id: 5 },
        },
        {
          session_id: 'root2',
          _max: { timestamp: testDate },
          _count: { id: 3 },
        },
      ]);

      // Mock chatHistory.findFirst for first and last agent messages
      (prismaService.chatHistory.findFirst as jest.Mock).mockResolvedValue({
        content: 'test message',
        agent_type: 'cv-writer',
      });

      // Mock chatSession.findUnique for initial context
      (prismaService.chatSession.findUnique as jest.Mock).mockResolvedValue({
        id: 'root1',
        initial_cv_id: null,
        initial_cv_name: null,
        initial_job_title: null,
        initial_company_name: null,
        initial_job_description: null,
        initial_job_post_url: null,
      });

      const result = await chatService.getSessionsForUser(auth0_user_id);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data;
        expect(data.length).toBe(2);
        expect(data.some((s) => s.id === 'root1')).toBe(true);
        expect(data.some((s) => s.id === 'root2')).toBe(true);
        expect(data.some((s) => s.id === 'child1')).toBe(false);
      }
    });

    it("reads a listed session's context only from the user's own session", async () => {
      // A message the user once added to another user's session lists that
      // session; its context belongs to the other user and is not read
      const testDate = new Date();
      (prismaService.chatHistory.findMany as jest.Mock).mockResolvedValue([
        { session_id: 'foreign-session' },
      ]);
      (prismaService.chatSession.findMany as jest.Mock).mockResolvedValue([]);
      (prismaService.chatHistory.groupBy as jest.Mock).mockResolvedValue([
        {
          session_id: 'foreign-session',
          _max: { timestamp: testDate },
          _count: { id: 1 },
        },
      ]);
      (prismaService.chatHistory.findFirst as jest.Mock).mockResolvedValue(
        null,
      );
      // The stored session belongs to the other user
      (prismaService.chatSession.findUnique as jest.Mock).mockImplementation(
        ({ where }: { where: { id: string; auth0_user_id?: string } }) =>
          Promise.resolve(
            [undefined, 'other-user'].includes(where.auth0_user_id)
              ? { active_context: { cvId: 'cv-other' } }
              : null,
          ),
      );

      const result = await chatService.getSessionsForUser('test-user');

      expect(prismaService.chatSession.findUnique).toHaveBeenCalledWith({
        where: { id: 'foreign-session', auth0_user_id: 'test-user' },
        select: { active_context: true, active_context_updated_at: true },
      });
      expect(result.success && result.data[0].activeContext).toBeUndefined();
    });
  });

  describe('getSessionsForUser queries', () => {
    it('reads no message content for the group, and only the column each lookup needs', async () => {
      const testDate = new Date();
      (prismaService.chatHistory.findMany as jest.Mock).mockResolvedValue([
        { session_id: 'root1' },
      ]);
      (prismaService.chatSession.findMany as jest.Mock).mockResolvedValue([]);
      (prismaService.chatHistory.groupBy as jest.Mock).mockResolvedValue([
        {
          session_id: 'root1',
          _max: { timestamp: testDate },
          _count: { id: 2 },
        },
      ]);
      (prismaService.chatHistory.findFirst as jest.Mock)
        .mockResolvedValueOnce({ content: 'First message' })
        .mockResolvedValueOnce({ agent_type: 'curri' });
      (prismaService.chatSession.findUnique as jest.Mock).mockResolvedValue(
        null,
      );

      const result = await chatService.getSessionsForUser('test-user');

      const groupArgs = (prismaService.chatHistory.groupBy as jest.Mock).mock
        .calls[0][0] as Record<string, unknown>;
      expect(groupArgs).not.toHaveProperty('_min');
      const findFirst = prismaService.chatHistory.findFirst as jest.Mock;
      expect(findFirst.mock.calls[0][0]).toMatchObject({
        select: { content: true },
      });
      expect(findFirst.mock.calls[1][0]).toMatchObject({
        select: { agent_type: true },
      });
      expect(result.success && result.data[0]).toMatchObject({
        titlePreview: 'First message',
        lastAgentType: 'curri',
        messageCount: 2,
      });
    });
  });

  describe('getMessagesWithParent', () => {
    const session = { id: 'session-1', parent_session_id: null };
    const row = (n: number) => ({ id: `m${n}`, timestamp: new Date(n) });

    beforeEach(() => {
      (prismaService.chatSession.findUnique as jest.Mock).mockResolvedValue(
        session,
      );
      (prismaService.chatSession.findMany as jest.Mock).mockResolvedValue([]);
    });

    it('is a 404 for a session the user does not have', async () => {
      (prismaService.chatSession.findUnique as jest.Mock).mockResolvedValue(
        null,
      );

      const result = await chatService.getMessagesWithParent('user', 'nope');

      expect(!result.success && result.error).toBeInstanceOf(NotFoundException);
    });

    it('asks the database for the newest rows when a limit is given, and returns them oldest first', async () => {
      (prismaService.chatHistory.findMany as jest.Mock).mockResolvedValue([
        row(5),
        row(4),
      ]);

      const result = await chatService.getMessagesWithParent(
        'user',
        'session-1',
        2,
      );

      expect(prismaService.chatHistory.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: 'user', session_id: { in: ['session-1'] } },
        orderBy: { timestamp: 'desc' },
        take: 2,
      });
      expect(result.success && result.data.map((m) => m.id)).toEqual([
        'm4',
        'm5',
      ]);
    });

    it('reads every row oldest first without a limit', async () => {
      (prismaService.chatHistory.findMany as jest.Mock).mockResolvedValue([
        row(1),
        row(2),
      ]);

      const result = await chatService.getMessagesWithParent(
        'user',
        'session-1',
      );

      expect(prismaService.chatHistory.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: 'user', session_id: { in: ['session-1'] } },
        orderBy: { timestamp: 'asc' },
      });
      expect(result.success && result.data).toHaveLength(2);
    });
  });
});
