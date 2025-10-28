import { Test, TestingModule } from '@nestjs/testing';
import { AgentStreamingService } from '../agent-streaming.service';
import { ChatService } from '../../../chat/chat.service';
import { LoggerService } from '../../../logger/logger.service';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { AgentStateDebuggerService } from '../../services/agent-state-debugger.service';
import { AgentBillingService } from '../../services/agent-billing.service';
import { CvService } from '../../../cv/cv.service';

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
  let agentBillingService: jest.Mocked<AgentBillingService>;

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
          provide: AgentBillingService,
          useValue: {
            processUsageBilling: jest.fn(),
          },
        },
        {
          provide: CvService,
          useValue: {
            createCvMetadata: jest.fn(),
            updateCvPreviewContent: jest.fn(),
            getCvMetadata: jest.fn(),
            listCvMetadata: jest.fn(),
            deleteCvMetadata: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AgentStreamingService>(AgentStreamingService);
    chatService = module.get(ChatService);
    logger = module.get(LoggerService);
    taskManagementService = module.get(TaskManagementService);
    agentStateDebuggerService = module.get(AgentStateDebuggerService);
    agentBillingService = module.get(AgentBillingService);
  });

  describe('extractTokenUsageFromChunk', () => {
    it('should extract token usage from response_metadata format', () => {
      const extractMethod = (service as any).extractTokenUsageFromChunk.bind(
        service,
      );

      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
              },
              model_name: 'gpt-4o',
            },
          },
        ],
      };

      const result = extractMethod(nodeOutput);

      expect(result).toEqual({
        model: 'gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
      });
    });

    it('should extract token usage from usage_metadata format', () => {
      const extractMethod = (service as any).extractTokenUsageFromChunk.bind(
        service,
      );

      const nodeOutput = {
        messages: [
          {
            usage_metadata: {
              input_tokens: 200,
              output_tokens: 100,
            },
          },
        ],
      };

      const result = extractMethod(nodeOutput, 'claude-3-5-sonnet-20241022');

      expect(result).toEqual({
        model: 'claude-3-5-sonnet-20241022',
        promptTokens: 200,
        completionTokens: 100,
      });
    });

    it('should return null when no token usage is found', () => {
      const extractMethod = (service as any).extractTokenUsageFromChunk.bind(
        service,
      );

      const nodeOutput = {
        messages: [
          {
            content: 'Some message without token usage',
          },
        ],
      };

      const result = extractMethod(nodeOutput);

      expect(result).toBeNull();
    });

    it('should use fallback model name when not in metadata', () => {
      const extractMethod = (service as any).extractTokenUsageFromChunk.bind(
        service,
      );

      const nodeOutput = {
        messages: [
          {
            usage_metadata: {
              input_tokens: 150,
              output_tokens: 75,
            },
          },
        ],
      };

      const result = extractMethod(nodeOutput, 'gemini-1.5-pro');

      expect(result).toEqual({
        model: 'gemini-1.5-pro',
        promptTokens: 150,
        completionTokens: 75,
      });
    });
  });

  describe('accumulateTokenUsage', () => {
    it('should accumulate token usage for multiple models', () => {
      const accumulateMethod = (service as any).accumulateTokenUsage.bind(
        service,
      );

      const sessionUsage = {
        modelUsage: new Map(),
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokens: 0,
      };

      // First chunk with GPT-4
      accumulateMethod(sessionUsage, {
        model: 'gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
      });

      expect(sessionUsage.modelUsage.has('gpt-4o')).toBe(true);
      expect(sessionUsage.modelUsage.get('gpt-4o')).toEqual({
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
      });
      expect(sessionUsage.totalPromptTokens).toBe(100);
      expect(sessionUsage.totalCompletionTokens).toBe(50);
      expect(sessionUsage.totalTokens).toBe(150);

      // Second chunk with Claude
      accumulateMethod(sessionUsage, {
        model: 'claude-3-5-sonnet-20241022',
        promptTokens: 200,
        completionTokens: 100,
      });

      expect(sessionUsage.modelUsage.has('claude-3-5-sonnet-20241022')).toBe(
        true,
      );
      expect(sessionUsage.modelUsage.get('claude-3-5-sonnet-20241022')).toEqual(
        {
          promptTokens: 200,
          completionTokens: 100,
          totalTokens: 300,
        },
      );
      expect(sessionUsage.totalPromptTokens).toBe(300);
      expect(sessionUsage.totalCompletionTokens).toBe(150);
      expect(sessionUsage.totalTokens).toBe(450);

      // Verify both models are tracked
      expect(sessionUsage.modelUsage.size).toBe(2);
    });

    it('should accumulate usage for the same model across multiple calls', () => {
      const accumulateMethod = (service as any).accumulateTokenUsage.bind(
        service,
      );

      const sessionUsage = {
        modelUsage: new Map(),
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokens: 0,
      };

      // First call with GPT-4
      accumulateMethod(sessionUsage, {
        model: 'gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
      });

      // Second call with the same model
      accumulateMethod(sessionUsage, {
        model: 'gpt-4o',
        promptTokens: 150,
        completionTokens: 75,
      });

      // Verify usage is accumulated for the same model
      expect(sessionUsage.modelUsage.size).toBe(1);
      expect(sessionUsage.modelUsage.get('gpt-4o')).toEqual({
        promptTokens: 250, // 100 + 150
        completionTokens: 125, // 50 + 75
        totalTokens: 375, // 150 + 225
      });
      expect(sessionUsage.totalPromptTokens).toBe(250);
      expect(sessionUsage.totalCompletionTokens).toBe(125);
      expect(sessionUsage.totalTokens).toBe(375);
    });

    it('should handle three different models in a single execution', () => {
      const accumulateMethod = (service as any).accumulateTokenUsage.bind(
        service,
      );

      const sessionUsage = {
        modelUsage: new Map(),
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokens: 0,
      };

      // GPT-4 call
      accumulateMethod(sessionUsage, {
        model: 'gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
      });

      // Claude call
      accumulateMethod(sessionUsage, {
        model: 'claude-3-5-sonnet-20241022',
        promptTokens: 200,
        completionTokens: 100,
      });

      // Gemini call
      accumulateMethod(sessionUsage, {
        model: 'gemini-1.5-pro',
        promptTokens: 150,
        completionTokens: 75,
      });

      // Verify all three models are tracked separately
      expect(sessionUsage.modelUsage.size).toBe(3);
      expect(sessionUsage.modelUsage.has('gpt-4o')).toBe(true);
      expect(sessionUsage.modelUsage.has('claude-3-5-sonnet-20241022')).toBe(
        true,
      );
      expect(sessionUsage.modelUsage.has('gemini-1.5-pro')).toBe(true);

      // Verify totals
      expect(sessionUsage.totalPromptTokens).toBe(450); // 100 + 200 + 150
      expect(sessionUsage.totalCompletionTokens).toBe(225); // 50 + 100 + 75
      expect(sessionUsage.totalTokens).toBe(675); // 150 + 300 + 225
    });
  });
});
