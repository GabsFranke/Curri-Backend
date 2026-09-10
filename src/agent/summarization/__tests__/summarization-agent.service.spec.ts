import { Test, TestingModule } from '@nestjs/testing';
import { SummarizationAgentService } from '../summarization-agent.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ChatService } from 'src/chat/chat.service';
import { LoggerService } from 'src/logger/logger.service';
import { ModelsConfigService } from 'src/models-config/models-config.service';
import { InternalServerErrorException } from '@nestjs/common';
import { ChatRole } from '@prisma/client';
import { success, failure } from 'src/common/types/result.type';

describe('SummarizationAgentService', () => {
  let service: SummarizationAgentService;
  let llmProxyService: jest.Mocked<LlmProxyService>;
  let chatService: jest.Mocked<ChatService>;
  let loggerService: jest.Mocked<LoggerService>;

  beforeEach(async () => {
    const mockLlmProxyService = {
      getChatModel: jest.fn(),
      // Summarisation prefers Gemini but accepts whatever is configured.
      resolvePreferredProvider: jest.fn((preferred: string) => preferred),
    };

    const mockChatService = {
      getMessages: jest.fn(),
    };

    const mockLoggerService = {
      setPath: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
    };

    const mockModelsConfigService = {
      getAvailableModels: jest.fn().mockReturnValue([
        {
          id: 'gemini-2.0-flash-exp',
          maxContextLength: 200000,
        },
      ]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SummarizationAgentService,
        { provide: LlmProxyService, useValue: mockLlmProxyService },
        { provide: ChatService, useValue: mockChatService },
        { provide: LoggerService, useValue: mockLoggerService },
        { provide: ModelsConfigService, useValue: mockModelsConfigService },
      ],
    }).compile();

    service = module.get<SummarizationAgentService>(SummarizationAgentService);
    llmProxyService = module.get(LlmProxyService);
    chatService = module.get(ChatService);
    loggerService = module.get(LoggerService);
  });

  describe('summarizeSession', () => {
    const mockUserId = 'user-123';
    const mockSessionId = 'session-456';
    const mockOriginalTokenCount = 10000;

    it('should generate summary with mock LLM', async () => {
      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'Hello, I need help with my CV',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '2',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.AGENT,
          content: 'I can help you with that. What would you like to do?',
          timestamp: new Date(),
          agent_type: 'cv-writer',
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '3',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'I want to add my work experience',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
      ];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue({
          content:
            'User requested help with CV, specifically adding work experience.',
          response_metadata: {
            tokenUsage: {
              promptTokens: 500,
              completionTokens: 100,
              totalTokens: 600,
            },
          },
        }),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as never);

      const result = await service.summarizeSession(
        mockUserId,
        mockSessionId,
        mockOriginalTokenCount,
      );

      expect(result.summary).toBe(
        'User requested help with CV, specifically adding work experience.',
      );
      expect(result.tokenUsage.promptTokens).toBe(500);
      expect(result.tokenUsage.completionTokens).toBe(100);
      expect(result.tokenUsage.totalTokens).toBe(600);
      expect(llmProxyService.resolvePreferredProvider).toHaveBeenCalledWith(
        'gemini',
      );
      expect(llmProxyService.getChatModel).toHaveBeenCalledWith(
        'fast',
        'gemini',
        {},
      );
    });

    it('should calculate target token count as 10% of max context length', async () => {
      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'Test message',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
      ];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      const mockLlm = {
        invoke: jest.fn().mockImplementation((prompt: string) => {
          // Verify the prompt includes the target token count
          // Default max context is 200000, so 10% = 20000
          expect(prompt).toContain('20000');
          return Promise.resolve({
            content: 'Summary',
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
                totalTokens: 150,
              },
            },
          });
        }),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as never);

      await service.summarizeSession(
        mockUserId,
        mockSessionId,
        mockOriginalTokenCount,
      );

      expect(mockLlm.invoke).toHaveBeenCalled();
    });

    it('should format prompt correctly', async () => {
      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'User message',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '2',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.AGENT,
          content: 'Agent response',
          timestamp: new Date(),
          agent_type: 'cv-writer',
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '3',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.SYSTEM,
          content: 'System message',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
      ];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      const mockLlm = {
        invoke: jest.fn().mockImplementation((prompt: string) => {
          // Verify prompt contains formatted messages
          expect(prompt).toContain('User: User message');
          expect(prompt).toContain('Agent: Agent response');
          expect(prompt).toContain('System: System message');
          expect(prompt).toContain('Preserve the Full Sequence');
          expect(prompt).toContain('Retain Critical State');
          expect(prompt).toContain('Distilled State Checkpoint');
          return Promise.resolve({
            content: 'Summary',
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
                totalTokens: 150,
              },
            },
          });
        }),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as never);

      await service.summarizeSession(
        mockUserId,
        mockSessionId,
        mockOriginalTokenCount,
      );

      expect(mockLlm.invoke).toHaveBeenCalled();
    });

    it('should handle error when fetching messages fails', async () => {
      chatService.getMessages.mockResolvedValue(
        failure(new InternalServerErrorException('Database error')),
      );

      await expect(
        service.summarizeSession(
          mockUserId,
          mockSessionId,
          mockOriginalTokenCount,
        ),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('should handle error when no messages found', async () => {
      const mockMessages: never[] = [];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      await expect(
        service.summarizeSession(
          mockUserId,
          mockSessionId,
          mockOriginalTokenCount,
        ),
      ).rejects.toThrow('No messages found to summarize');
    });

    it('should handle LLM invocation failure', async () => {
      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'Test message',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
      ];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      const mockLlm = {
        invoke: jest.fn().mockRejectedValue(new Error('LLM API error')),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as never);

      await expect(
        service.summarizeSession(
          mockUserId,
          mockSessionId,
          mockOriginalTokenCount,
        ),
      ).rejects.toThrow('Failed to generate summary using LLM');
    });

    it('should handle usage_metadata format (Anthropic/Google)', async () => {
      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'Test message',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
      ];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      const mockLlm = {
        invoke: jest.fn().mockResolvedValue({
          content: 'Summary',
          usage_metadata: {
            input_tokens: 300,
            output_tokens: 75,
            total_tokens: 375,
          },
        }),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as never);

      const result = await service.summarizeSession(
        mockUserId,
        mockSessionId,
        mockOriginalTokenCount,
      );

      expect(result.tokenUsage.promptTokens).toBe(300);
      expect(result.tokenUsage.completionTokens).toBe(75);
      expect(result.tokenUsage.totalTokens).toBe(375);
    });

    it('should include TOOL_CALL and TOOL_RESULT messages in prompt', async () => {
      const mockMessages = [
        {
          id: '1',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.USER,
          content: 'User message',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '2',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.TOOL_CALL,
          content: '{"tool": "test_tool", "args": {}}',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '3',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.TOOL_RESULT,
          content: '{"result": "success"}',
          timestamp: new Date(),
          agent_type: null,
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
        {
          id: '4',
          auth0_user_id: mockUserId,
          session_id: mockSessionId,
          role: ChatRole.AGENT,
          content: 'Agent response',
          timestamp: new Date(),
          agent_type: 'cv-writer',
          metadata: {},
          created_at: new Date(),
          elapsed_time: null,
          credits_used: null,
        },
      ];

      chatService.getMessages.mockResolvedValue(success(mockMessages));

      const mockLlm = {
        invoke: jest.fn().mockImplementation((prompt: string) => {
          // Verify all messages including tool calls/results are in the prompt
          expect(prompt).toContain('User: User message');
          expect(prompt).toContain('Tool_call:');
          expect(prompt).toContain('Tool_result:');
          expect(prompt).toContain('Agent: Agent response');
          return Promise.resolve({
            content: 'Summary',
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
                totalTokens: 150,
              },
            },
          });
        }),
      };

      llmProxyService.getChatModel.mockReturnValue(mockLlm as never);

      await service.summarizeSession(
        mockUserId,
        mockSessionId,
        mockOriginalTokenCount,
      );

      expect(mockLlm.invoke).toHaveBeenCalled();
    });
  });
});
