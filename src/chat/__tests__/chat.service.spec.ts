import { Test, TestingModule } from '@nestjs/testing';
import { ChatService } from '../chat.service';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { LangGraphCheckpointerService } from '../../agent/services/langgraph-checkpointer.service';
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
        {
          provide: LangGraphCheckpointerService,
          useValue: {},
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
          _min: { timestamp: testDate, content: 'First message' },
          _max: { timestamp: testDate },
          _count: { id: 5 },
        },
        {
          session_id: 'root2',
          _min: { timestamp: testDate, content: 'Another message' },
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
  });
});
