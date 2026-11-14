import { AIMessage } from '@langchain/core/messages';
import { Decimal } from '@prisma/client/runtime/client';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { TokenUsageExtractorService } from '../../agent-streaming/services/token-usage-extractor.service';
import { AgentUsageBillingService } from './agent-usage-billing';

const logger = {
  log: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

function bedrockMessage(id = 'msg-1'): AIMessage {
  return new AIMessage({
    id,
    content: 'hi',
    response_metadata: { model_provider: 'bedrock-converse' },
    usage_metadata: {
      input_tokens: 4257,
      output_tokens: 90,
      total_tokens: 4347,
      input_token_details: { cache_read: 4000, cache_creation: 200 },
    },
  });
}

describe('AgentUsageBillingService', () => {
  const billingService = { calculateCostInCents: jest.fn() };
  const agentBillingService = {
    checkBalanceBeforeInvocation: jest.fn(),
    processUsageBilling: jest.fn(),
  };
  let service: AgentUsageBillingService;

  beforeEach(() => {
    jest.clearAllMocks();
    billingService.calculateCostInCents.mockReturnValue(new Decimal(2.5));
    agentBillingService.checkBalanceBeforeInvocation.mockResolvedValue(
      undefined,
    );
    agentBillingService.processUsageBilling.mockResolvedValue(undefined);
    service = new AgentUsageBillingService(
      billingService as never,
      agentBillingService as never,
      new TokenUsageExtractorService(logger as never),
      logger as never,
    );
  });

  describe('extractUsage', () => {
    it('splits Bedrock input into prompt, cache read and cache write', () => {
      expect(service.extractUsage(bedrockMessage(), 'claude-x')).toEqual({
        model: 'claude-x',
        promptTokens: 57,
        completionTokens: 90,
        cacheReadTokens: 4000,
        cacheWriteTokens: 200,
      });
    });

    it('prices a Bedrock reply by the model name the fallback model stamped on it', () => {
      const message = bedrockMessage();
      message.response_metadata = {
        ...message.response_metadata,
        model_name: 'zai.glm-5',
      };

      expect(service.extractUsage(message, 'claude-x')?.model).toBe(
        'zai.glm-5',
      );
    });

    it('bills the whole input as prompt for other providers', () => {
      const message = new AIMessage({
        id: 'g-1',
        content: 'hi',
        response_metadata: { model_provider: 'google-genai' },
        usage_metadata: {
          input_tokens: 1000,
          output_tokens: 50,
          total_tokens: 1050,
          input_token_details: { cache_read: 900 },
        },
      });

      expect(service.extractUsage(message, 'gemini-x')).toEqual({
        model: 'gemini-x',
        promptTokens: 1000,
        completionTokens: 50,
      });
    });

    it('is null for a message without usage', () => {
      expect(service.extractUsage(new AIMessage('hi'))).toBeNull();
    });
  });

  describe('billMessage', () => {
    const base = () => ({
      message: bedrockMessage(),
      userId: 'user-1',
      sessionId: 'session-1',
      runKey: 'task-1',
      taskId: 'task-1',
      agentType: 'curri',
      fallbackModelName: 'claude-x',
      billed: new Set<string>(),
    });

    it('bills with the agent-call key and returns the cost', async () => {
      const options = base();

      const credits = await service.billMessage(options);

      expect(credits).toBe(2.5);
      expect(agentBillingService.processUsageBilling).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ promptTokens: 57, cacheReadTokens: 4000 }),
        {
          sessionId: 'session-1',
          agentTaskId: 'task-1',
          agentType: 'curri',
          idempotencyKey: 'agent-call:task-1:msg-1',
        },
      );
      expect(options.billed.has('agent-call:task-1:msg-1')).toBe(true);
    });

    it('bills a message id once per run', async () => {
      const options = base();

      await service.billMessage(options);
      const second = await service.billMessage(options);

      expect(second).toBe(0);
      expect(agentBillingService.processUsageBilling).toHaveBeenCalledTimes(1);
    });

    it('uses the run id as the key of a headless run', async () => {
      await service.billMessage({
        ...base(),
        runKey: 'run-9',
        taskId: undefined,
      });

      expect(agentBillingService.processUsageBilling).toHaveBeenCalledWith(
        'user-1',
        expect.anything(),
        expect.objectContaining({
          agentTaskId: undefined,
          idempotencyKey: 'agent-call:run-9:msg-1',
        }),
      );
    });

    it('charges what is left, then calls onInsufficientFunds, when the balance is short', async () => {
      const error = new InsufficientFundsException(5, 1);
      agentBillingService.checkBalanceBeforeInvocation.mockRejectedValue(error);
      agentBillingService.processUsageBilling.mockResolvedValue(new Decimal(1));
      const onInsufficientFunds = jest.fn();
      const options = { ...base(), onInsufficientFunds };

      const credits = await service.billMessage(options);

      expect(credits).toBe(1);
      expect(agentBillingService.processUsageBilling).toHaveBeenCalledTimes(1);
      expect(agentBillingService.processUsageBilling).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ model: 'claude-x' }),
        {
          sessionId: 'session-1',
          agentTaskId: 'task-1',
          agentType: 'curri',
          idempotencyKey: 'agent-call:task-1:msg-1',
          capAtBalance: true,
        },
      );
      expect(onInsufficientFunds).toHaveBeenCalledWith(
        error,
        expect.objectContaining({ model: 'claude-x' }),
      );
      expect(options.billed.has('agent-call:task-1:msg-1')).toBe(true);
    });

    it('still ends the run when the call was charged already', async () => {
      agentBillingService.checkBalanceBeforeInvocation.mockRejectedValue(
        new InsufficientFundsException(5, 1),
      );
      agentBillingService.processUsageBilling.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );
      const onInsufficientFunds = jest.fn();

      const credits = await service.billMessage({
        ...base(),
        onInsufficientFunds,
      });

      expect(credits).toBe(0);
      expect(onInsufficientFunds).toHaveBeenCalledTimes(1);
    });

    it('throws insufficient funds when nobody handles it', async () => {
      agentBillingService.checkBalanceBeforeInvocation.mockRejectedValue(
        new InsufficientFundsException(5, 1),
      );

      await expect(service.billMessage(base())).rejects.toBeInstanceOf(
        InsufficientFundsException,
      );
      expect(agentBillingService.processUsageBilling).not.toHaveBeenCalled();
    });
  });
  describe('billUsage', () => {
    const usage = {
      model: 'claude-x',
      promptTokens: 100,
      completionTokens: 20,
    };
    const base = () => ({
      usage,
      callId: 'job-analysis:abc',
      userId: 'user-1',
      sessionId: 'session-1',
      runKey: 'task-1',
      taskId: 'task-1',
      agentType: 'curri',
      billed: new Set<string>(),
    });

    it('bills the given usage under agent-call:<runKey>:<callId>, once', async () => {
      const options = base();

      await expect(service.billUsage(options)).resolves.toBe(2.5);
      await expect(service.billUsage(options)).resolves.toBe(0);

      expect(agentBillingService.processUsageBilling).toHaveBeenCalledTimes(1);
      expect(agentBillingService.processUsageBilling).toHaveBeenCalledWith(
        'user-1',
        usage,
        expect.objectContaining({
          idempotencyKey: 'agent-call:task-1:job-analysis:abc',
        }),
      );
    });

    it('treats a key the database already holds as billed, without failing the run', async () => {
      agentBillingService.processUsageBilling.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );
      const options = base();

      await expect(service.billUsage(options)).resolves.toBe(0);
      expect(options.billed.has('agent-call:task-1:job-analysis:abc')).toBe(
        true,
      );
    });

    it('rethrows other billing errors', async () => {
      agentBillingService.processUsageBilling.mockRejectedValue(
        new Error('database down'),
      );

      await expect(service.billUsage(base())).rejects.toThrow('database down');
    });
  });
});
