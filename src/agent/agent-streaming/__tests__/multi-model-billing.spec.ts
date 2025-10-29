import { Test, TestingModule } from '@nestjs/testing';
import { AgentStreamingService } from '../agent-streaming.service';
import { ChatService } from '../../../chat/chat.service';
import { LoggerService } from '../../../logger/logger.service';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { AgentStateDebuggerService } from '../../services/agent-state-debugger.service';
import { AgentBillingService } from '../../services/agent-billing.service';
import { CvService } from '../../../cv/cv.service';
import { STORAGE_SERVICE } from '../../../storage/storage.service.interface';

/**
 * Test suite for multi-model token usage extraction and billing
 *
 * Tests the extraction of token usage from different LLM response formats
 * (OpenAI, Anthropic, Google) to ensure proper billing per chunk.
 */
describe('AgentStreamingService - Multi-Model Billing', () => {
  let service: AgentStreamingService;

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
        {
          provide: STORAGE_SERVICE,
          useValue: {
            uploadFile: jest.fn(),
            deleteFile: jest.fn(),
            getSignedUrl: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AgentStreamingService>(AgentStreamingService);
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
});
