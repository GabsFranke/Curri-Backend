import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AgentStreamingService } from '../agent-streaming.service';
import { ChatService } from '../../../chat/chat.service';
import { LoggerService } from '../../../logger/logger.service';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { AgentStateDebuggerService } from '../../services/agent-state-debugger.service';

/**
 * Test suite for multi-model token usage tracking and billing
 *
 * This addresses the issue where agent executions using multiple LLM models
 * (e.g., switching from GPT-4 to Claude mid-execution) were incorrectly
 * attributing all token usage to the first model encountered.
 */
describe('AgentStreamingService - Multi-Model Billing', () => {
  let service: AgentStreamingService;
  let chatService: jest.Mocked<ChatService>;
  let logger: jest.Mocked<LoggerService>;
  let taskManagementService: jest.Mocked<TaskManagementService>;
  let agentStateDebuggerService: jest.Mocked<AgentStateDebuggerService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentStreamingService,
        {
          provide: ChatService,
          useValue: {
            addMessage: jest.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            setPath: jest.fn(),
            log: jest.fn(),
            debug: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
          },
        },
        {
          provide: TaskManagementService,
          useValue: {
            pauseTask: jest.fn(),
            saveGraphState: jest.fn(),
          },
        },
        {
          provide: AgentStateDebuggerService,
          useValue: {
            recordNodeExecution: jest.fn(),
            captureStateSnapshot: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AgentStreamingService>(AgentStreamingService);
    chatService = module.get(ChatService);
    logger = module.get(LoggerService);
    taskManagementService = module.get(TaskManagementService);
    agentStateDebuggerService = module.get(AgentStateDebuggerService);
  });

  describe('extractAndAccumulateTokenUsage', () => {
    it('should track token usage separately for multiple models', () => {
      // Access the private method through reflection for testing
      const extractMethod = (
        service as any
      ).extractAndAccumulateTokenUsage.bind(service);

      // Initialize token usage accumulator
      const tokenUsage = {
        modelUsage: new Map(),
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokens: 0,
      };

      // Simulate first LLM call with GPT-4
      const nodeOutput1 = {
        messages: [
          {
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
                totalTokens: 150,
              },
              model_name: 'gpt-4o',
            },
          },
        ],
      };

      extractMethod(nodeOutput1, tokenUsage);

      // Verify GPT-4 usage is tracked
      expect(tokenUsage.modelUsage.has('gpt-4o')).toBe(true);
      expect(tokenUsage.modelUsage.get('gpt-4o')).toEqual({
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
      });
      expect(tokenUsage.totalPromptTokens).toBe(100);
      expect(tokenUsage.totalCompletionTokens).toBe(50);
      expect(tokenUsage.totalTokens).toBe(150);

      // Simulate second LLM call with Claude
      const nodeOutput2 = {
        messages: [
          {
            usage_metadata: {
              input_tokens: 200,
              output_tokens: 100,
              total_tokens: 300,
            },
          },
        ],
      };

      extractMethod(nodeOutput2, tokenUsage);

      // Verify Claude usage is tracked separately
      // Note: usage_metadata format doesn't include model name, so it's tracked as 'unknown'
      expect(tokenUsage.modelUsage.has('unknown')).toBe(true);
      expect(tokenUsage.modelUsage.get('unknown')).toEqual({
        promptTokens: 200,
        completionTokens: 100,
        totalTokens: 300,
      });

      // Verify totals are accumulated correctly
      expect(tokenUsage.totalPromptTokens).toBe(300); // 100 + 200
      expect(tokenUsage.totalCompletionTokens).toBe(150); // 50 + 100
      expect(tokenUsage.totalTokens).toBe(450); // 150 + 300

      // Verify both models are tracked
      expect(tokenUsage.modelUsage.size).toBe(2);
    });

    it('should accumulate usage for the same model across multiple calls', () => {
      const extractMethod = (
        service as any
      ).extractAndAccumulateTokenUsage.bind(service);

      const tokenUsage = {
        modelUsage: new Map(),
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokens: 0,
      };

      // First call with GPT-4
      const nodeOutput1 = {
        messages: [
          {
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
                totalTokens: 150,
              },
              model_name: 'gpt-4o',
            },
          },
        ],
      };

      extractMethod(nodeOutput1, tokenUsage);

      // Second call with the same model
      const nodeOutput2 = {
        messages: [
          {
            response_metadata: {
              tokenUsage: {
                promptTokens: 150,
                completionTokens: 75,
                totalTokens: 225,
              },
              model_name: 'gpt-4o',
            },
          },
        ],
      };

      extractMethod(nodeOutput2, tokenUsage);

      // Verify usage is accumulated for the same model
      expect(tokenUsage.modelUsage.size).toBe(1);
      expect(tokenUsage.modelUsage.get('gpt-4o')).toEqual({
        promptTokens: 250, // 100 + 150
        completionTokens: 125, // 50 + 75
        totalTokens: 375, // 150 + 225
      });
      expect(tokenUsage.totalPromptTokens).toBe(250);
      expect(tokenUsage.totalCompletionTokens).toBe(125);
      expect(tokenUsage.totalTokens).toBe(375);
    });

    it('should handle three different models in a single execution', () => {
      const extractMethod = (
        service as any
      ).extractAndAccumulateTokenUsage.bind(service);

      const tokenUsage = {
        modelUsage: new Map(),
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokens: 0,
      };

      // GPT-4 call
      extractMethod(
        {
          messages: [
            {
              response_metadata: {
                tokenUsage: {
                  promptTokens: 100,
                  completionTokens: 50,
                  totalTokens: 150,
                },
                model_name: 'gpt-4o',
              },
            },
          ],
        },
        tokenUsage,
      );

      // Claude call
      extractMethod(
        {
          messages: [
            {
              response_metadata: {
                tokenUsage: {
                  promptTokens: 200,
                  completionTokens: 100,
                  totalTokens: 300,
                },
                model_name: 'claude-3-5-sonnet-20241022',
              },
            },
          ],
        },
        tokenUsage,
      );

      // Gemini call
      extractMethod(
        {
          messages: [
            {
              response_metadata: {
                tokenUsage: {
                  promptTokens: 150,
                  completionTokens: 75,
                  totalTokens: 225,
                },
                model_name: 'gemini-1.5-pro',
              },
            },
          ],
        },
        tokenUsage,
      );

      // Verify all three models are tracked separately
      expect(tokenUsage.modelUsage.size).toBe(3);
      expect(tokenUsage.modelUsage.has('gpt-4o')).toBe(true);
      expect(tokenUsage.modelUsage.has('claude-3-5-sonnet-20241022')).toBe(
        true,
      );
      expect(tokenUsage.modelUsage.has('gemini-1.5-pro')).toBe(true);

      // Verify totals
      expect(tokenUsage.totalPromptTokens).toBe(450); // 100 + 200 + 150
      expect(tokenUsage.totalCompletionTokens).toBe(225); // 50 + 100 + 75
      expect(tokenUsage.totalTokens).toBe(675); // 150 + 300 + 225
    });
  });
});
