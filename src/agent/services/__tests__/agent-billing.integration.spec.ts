import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AgentBillingService } from '../agent-billing.service';
import {
  BillingService,
  InsufficientFundsException,
} from '../../../billing/billing.service';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { TransactionType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

describe('AgentBillingService Integration Tests', () => {
  let agentBillingService: AgentBillingService;
  let billingService: any;
  let prismaService: any;
  let loggerService: any;

  const mockLlmConfig = {
    costs: {
      openai: {
        'gpt-4o': {
          promptTokensPerDollar: 200000,
          completionTokensPerDollar: 66666,
        },
        'gpt-3.5-turbo': {
          promptTokensPerDollar: 2000000,
          completionTokensPerDollar: 2000000,
        },
      },
      anthropic: {
        'claude-3-5-sonnet-20241022': {
          promptTokensPerDollar: 333333,
          completionTokensPerDollar: 66666,
        },
      },
      gemini: {
        'gemini-2.0-flash-exp': {
          promptTokensPerDollar: 10485760,
          completionTokensPerDollar: 2621440,
        },
      },
    },
  };

  const mockBillingConfig = {
    markupPercentage: 20,
    lowBalanceThresholdCents: 300,
    minimumBalanceCents: 0,
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'llm') {
        return mockLlmConfig;
      }
      if (key === 'billing') {
        return mockBillingConfig;
      }
      return null;
    }),
  };

  const mockLoggerService = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    setPath: jest.fn(),
  };

  beforeEach(async () => {
    const mockBillingService = {
      getBalance: jest.fn(),
      addBalance: jest.fn(),
      deductBalance: jest.fn(),
      checkSufficientBalance: jest.fn(),
      calculateCostInCents: jest.fn(),
    };

    const mockPrismaService: any = {
      appUser: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      transaction: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn((callback: any) => callback(mockPrismaService)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentBillingService,
        {
          provide: BillingService,
          useValue: mockBillingService,
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    agentBillingService = module.get<AgentBillingService>(AgentBillingService);
    billingService = module.get(BillingService);
    prismaService = module.get(PrismaService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('End-to-End Agent Invocation with Billing', () => {
    it('should successfully process agent invocation with sufficient balance', async () => {
      const auth0UserId = 'auth0|user123';
      const sessionId = 'session_123';
      const agentTaskId = 'task_123';
      const estimatedCostCents = 100;
      const actualCostCents = new Decimal(95);

      // Mock sufficient balance check
      billingService.checkSufficientBalance.mockResolvedValue(true);
      billingService.getBalance.mockResolvedValue(new Decimal(1000));

      // Mock cost calculation
      billingService.calculateCostInCents.mockResolvedValue(actualCostCents);

      // Mock balance deduction
      billingService.deductBalance.mockResolvedValue(undefined);

      // Step 1: Check balance before invocation
      await agentBillingService.checkBalanceBeforeInvocation(
        auth0UserId,
        estimatedCostCents,
      );

      expect(billingService.checkSufficientBalance).toHaveBeenCalledWith(
        auth0UserId,
        estimatedCostCents,
      );

      // Step 2: Simulate agent execution and process billing
      const tokenUsage = {
        model: 'gpt-4o',
        promptTokens: 1000,
        completionTokens: 500,
      };

      const metadata = {
        sessionId,
        agentTaskId,
        agentType: 'cv-writer',
      };

      await agentBillingService.processUsageBilling(
        auth0UserId,
        tokenUsage,
        metadata,
      );

      // Verify cost calculation was called
      expect(billingService.calculateCostInCents).toHaveBeenCalledWith(
        tokenUsage,
      );

      // Verify balance was deducted
      expect(billingService.deductBalance).toHaveBeenCalledWith(
        auth0UserId,
        actualCostCents,
        {
          description: 'AI agent usage - cv-writer',
          sessionId,
          agentTaskId,
          modelName: 'gpt-4o',
          promptTokens: 1000,
          completionTokens: 500,
        },
      );
    });

    it('should handle multiple agent invocations in sequence', async () => {
      const auth0UserId = 'auth0|user456';
      const sessionId = 'session_456';

      // First invocation
      billingService.checkSufficientBalance.mockResolvedValueOnce(true);
      billingService.calculateCostInCents.mockResolvedValueOnce(
        new Decimal(50),
      );
      billingService.deductBalance.mockResolvedValueOnce(undefined);

      await agentBillingService.checkBalanceBeforeInvocation(auth0UserId, 50);
      await agentBillingService.processUsageBilling(
        auth0UserId,
        { model: 'gpt-3.5-turbo', promptTokens: 500, completionTokens: 300 },
        { sessionId, agentType: 'profile-builder' },
      );

      // Second invocation
      billingService.checkSufficientBalance.mockResolvedValueOnce(true);
      billingService.calculateCostInCents.mockResolvedValueOnce(
        new Decimal(75),
      );
      billingService.deductBalance.mockResolvedValueOnce(undefined);

      await agentBillingService.checkBalanceBeforeInvocation(auth0UserId, 75);
      await agentBillingService.processUsageBilling(
        auth0UserId,
        { model: 'gpt-4o', promptTokens: 800, completionTokens: 400 },
        { sessionId, agentType: 'cv-writer' },
      );

      // Verify both invocations were processed
      expect(billingService.deductBalance).toHaveBeenCalledTimes(2);
      expect(billingService.calculateCostInCents).toHaveBeenCalledTimes(2);
    });

    it('should track different LLM models correctly', async () => {
      const auth0UserId = 'auth0|user789';
      const sessionId = 'session_789';

      const testCases = [
        {
          model: 'gpt-4o',
          promptTokens: 1000,
          completionTokens: 500,
          expectedCost: 100,
        },
        {
          model: 'claude-3-5-sonnet-20241022',
          promptTokens: 2000,
          completionTokens: 1000,
          expectedCost: 150,
        },
        {
          model: 'gemini-2.0-flash-exp',
          promptTokens: 5000,
          completionTokens: 2000,
          expectedCost: 50,
        },
      ];

      for (const testCase of testCases) {
        jest.clearAllMocks();

        billingService.calculateCostInCents.mockResolvedValue(
          new Decimal(testCase.expectedCost),
        );
        billingService.deductBalance.mockResolvedValue(undefined);

        await agentBillingService.processUsageBilling(
          auth0UserId,
          {
            model: testCase.model,
            promptTokens: testCase.promptTokens,
            completionTokens: testCase.completionTokens,
          },
          { sessionId, agentType: 'cv-writer' },
        );

        expect(billingService.calculateCostInCents).toHaveBeenCalledWith({
          model: testCase.model,
          promptTokens: testCase.promptTokens,
          completionTokens: testCase.completionTokens,
        });

        expect(billingService.deductBalance).toHaveBeenCalledWith(
          auth0UserId,
          testCase.expectedCost,
          expect.objectContaining({
            modelName: testCase.model,
          }),
        );
      }
    });
  });

  describe('Insufficient Funds Handling', () => {
    it('should throw InsufficientFundsException when balance is too low', async () => {
      const auth0UserId = 'auth0|pooruser';
      const estimatedCostCents = 500;
      const currentBalance = new Decimal(100);

      billingService.checkSufficientBalance.mockResolvedValue(false);
      billingService.getBalance.mockResolvedValue(currentBalance);

      await expect(
        agentBillingService.checkBalanceBeforeInvocation(
          auth0UserId,
          estimatedCostCents,
        ),
      ).rejects.toThrow(InsufficientFundsException);

      expect(billingService.checkSufficientBalance).toHaveBeenCalledWith(
        auth0UserId,
        estimatedCostCents,
      );
      expect(billingService.getBalance).toHaveBeenCalledWith(auth0UserId);
    });

    it('should prevent agent invocation when balance is exactly zero', async () => {
      const auth0UserId = 'auth0|zerobalance';
      const estimatedCostCents = 1;

      billingService.checkSufficientBalance.mockResolvedValue(false);
      billingService.getBalance.mockResolvedValue(new Decimal(0));

      await expect(
        agentBillingService.checkBalanceBeforeInvocation(
          auth0UserId,
          estimatedCostCents,
        ),
      ).rejects.toThrow(InsufficientFundsException);
    });

    it('should allow invocation when balance exactly matches estimated cost', async () => {
      const auth0UserId = 'auth0|exactbalance';
      const estimatedCostCents = 100;

      billingService.checkSufficientBalance.mockResolvedValue(true);
      billingService.getBalance.mockResolvedValue(new Decimal(100));

      await expect(
        agentBillingService.checkBalanceBeforeInvocation(
          auth0UserId,
          estimatedCostCents,
        ),
      ).resolves.not.toThrow();

      expect(billingService.checkSufficientBalance).toHaveBeenCalledWith(
        auth0UserId,
        estimatedCostCents,
      );
    });

    it('should not deduct balance if pre-check fails', async () => {
      const auth0UserId = 'auth0|insufficientuser';
      const estimatedCostCents = 1000;

      billingService.checkSufficientBalance.mockResolvedValue(false);
      billingService.getBalance.mockResolvedValue(new Decimal(500));

      try {
        await agentBillingService.checkBalanceBeforeInvocation(
          auth0UserId,
          estimatedCostCents,
        );
      } catch (error) {
        // Expected to throw
      }

      // Verify no deduction was attempted
      expect(billingService.deductBalance).not.toHaveBeenCalled();
    });
  });

  describe('Balance Deduction After Successful Invocation', () => {
    it('should deduct exact cost after agent execution', async () => {
      const auth0UserId = 'auth0|user999';
      const sessionId = 'session_999';
      const actualCostCents = new Decimal(123);

      billingService.calculateCostInCents.mockResolvedValue(actualCostCents);
      billingService.deductBalance.mockResolvedValue(undefined);

      const tokenUsage = {
        model: 'gpt-4o',
        promptTokens: 1234,
        completionTokens: 567,
      };

      await agentBillingService.processUsageBilling(auth0UserId, tokenUsage, {
        sessionId,
        agentTaskId: 'task_999',
        agentType: 'cv-writer',
      });

      expect(billingService.deductBalance).toHaveBeenCalledWith(
        auth0UserId,
        actualCostCents,
        expect.any(Object),
      );
    });

    it('should include all metadata in transaction log', async () => {
      const auth0UserId = 'auth0|metadatauser';
      const sessionId = 'session_metadata';
      const agentTaskId = 'task_metadata';
      const agentType = 'profile-builder';

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(50));
      billingService.deductBalance.mockResolvedValue(undefined);

      const tokenUsage = {
        model: 'claude-3-5-sonnet-20241022',
        promptTokens: 500,
        completionTokens: 250,
      };

      await agentBillingService.processUsageBilling(auth0UserId, tokenUsage, {
        sessionId,
        agentTaskId,
        agentType,
      });

      expect(billingService.deductBalance).toHaveBeenCalledWith(
        auth0UserId,
        50,
        {
          description: `AI agent usage - ${agentType}`,
          sessionId,
          agentTaskId,
          modelName: tokenUsage.model,
          promptTokens: tokenUsage.promptTokens,
          completionTokens: tokenUsage.completionTokens,
        },
      );
    });

    it('should handle zero-cost invocations gracefully', async () => {
      const auth0UserId = 'auth0|zerocost';
      const sessionId = 'session_zero';

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(0));
      billingService.deductBalance.mockResolvedValue(undefined);

      const tokenUsage = {
        model: 'gpt-3.5-turbo',
        promptTokens: 1,
        completionTokens: 1,
      };

      await agentBillingService.processUsageBilling(auth0UserId, tokenUsage, {
        sessionId,
        agentType: 'cv-writer',
      });

      // Should still call deductBalance even with 0 cost for logging purposes
      expect(billingService.deductBalance).toHaveBeenCalledWith(
        auth0UserId,
        0,
        expect.any(Object),
      );
    });

    it('should handle large token counts correctly', async () => {
      const auth0UserId = 'auth0|largeusage';
      const sessionId = 'session_large';
      const largeCostCents = new Decimal(5000); // $50.00

      billingService.calculateCostInCents.mockResolvedValue(largeCostCents);
      billingService.deductBalance.mockResolvedValue(undefined);

      const tokenUsage = {
        model: 'gpt-4o',
        promptTokens: 100000,
        completionTokens: 50000,
      };

      await agentBillingService.processUsageBilling(auth0UserId, tokenUsage, {
        sessionId,
        agentType: 'cv-writer',
      });

      expect(billingService.deductBalance).toHaveBeenCalledWith(
        auth0UserId,
        largeCostCents,
        expect.any(Object),
      );
    });
  });

  describe('Cost Estimation', () => {
    it('should estimate invocation cost accurately', async () => {
      const model = 'gpt-4o';
      const estimatedTokens = 1000;
      const expectedCost = new Decimal(100);

      billingService.calculateCostInCents.mockResolvedValue(expectedCost);

      const result = await agentBillingService.estimateInvocationCost(
        model,
        estimatedTokens,
      );

      expect(result.equals(expectedCost)).toBe(true);
      expect(billingService.calculateCostInCents).toHaveBeenCalledWith({
        model,
        promptTokens: 600, // 60% of 1000
        completionTokens: 400, // 40% of 1000
      });
    });

    it('should use conservative 60/40 split for estimation', async () => {
      const model = 'claude-3-5-sonnet-20241022';
      const estimatedTokens = 5000;

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(250));

      await agentBillingService.estimateInvocationCost(model, estimatedTokens);

      expect(billingService.calculateCostInCents).toHaveBeenCalledWith({
        model,
        promptTokens: 3000, // 60% of 5000
        completionTokens: 2000, // 40% of 5000
      });
    });

    it('should handle small token estimates', async () => {
      const model = 'gpt-3.5-turbo';
      const estimatedTokens = 10;

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(1));

      await agentBillingService.estimateInvocationCost(model, estimatedTokens);

      expect(billingService.calculateCostInCents).toHaveBeenCalledWith({
        model,
        promptTokens: 6, // 60% of 10, rounded up
        completionTokens: 4, // 40% of 10, rounded up
      });
    });
  });

  describe('Error Handling', () => {
    it('should propagate billing service errors', async () => {
      const auth0UserId = 'auth0|erroruser';
      const sessionId = 'session_error';

      billingService.calculateCostInCents.mockRejectedValue(
        new Error('Cost calculation failed'),
      );

      await expect(
        agentBillingService.processUsageBilling(
          auth0UserId,
          { model: 'gpt-4o', promptTokens: 100, completionTokens: 50 },
          { sessionId, agentType: 'cv-writer' },
        ),
      ).rejects.toThrow('Cost calculation failed');

      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should handle database errors during balance deduction', async () => {
      const auth0UserId = 'auth0|dberror';
      const sessionId = 'session_dberror';

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(100));
      billingService.deductBalance.mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(
        agentBillingService.processUsageBilling(
          auth0UserId,
          { model: 'gpt-4o', promptTokens: 1000, completionTokens: 500 },
          { sessionId, agentType: 'cv-writer' },
        ),
      ).rejects.toThrow('Database connection failed');

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Error processing usage billing'),
        expect.any(String),
      );
    });

    it('should handle unknown model gracefully', async () => {
      const auth0UserId = 'auth0|unknownmodel';
      const sessionId = 'session_unknown';

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(100)); // Fallback cost

      await agentBillingService.processUsageBilling(
        auth0UserId,
        {
          model: 'unknown-model-xyz',
          promptTokens: 1000,
          completionTokens: 500,
        },
        { sessionId, agentType: 'cv-writer' },
      );

      expect(billingService.calculateCostInCents).toHaveBeenCalledWith({
        model: 'unknown-model-xyz',
        promptTokens: 1000,
        completionTokens: 500,
      });
    });
  });

  describe('Concurrent Invocations', () => {
    it('should handle concurrent agent invocations for same user', async () => {
      const auth0UserId = 'auth0|concurrent';
      const sessionId1 = 'session_concurrent_1';
      const sessionId2 = 'session_concurrent_2';

      billingService.calculateCostInCents.mockResolvedValue(new Decimal(50));
      billingService.deductBalance.mockResolvedValue(undefined);

      // Simulate concurrent invocations
      const invocation1 = agentBillingService.processUsageBilling(
        auth0UserId,
        { model: 'gpt-4o', promptTokens: 500, completionTokens: 250 },
        { sessionId: sessionId1, agentType: 'cv-writer' },
      );

      const invocation2 = agentBillingService.processUsageBilling(
        auth0UserId,
        { model: 'gpt-4o', promptTokens: 600, completionTokens: 300 },
        { sessionId: sessionId2, agentType: 'profile-builder' },
      );

      await Promise.all([invocation1, invocation2]);

      // Both should complete successfully
      expect(billingService.deductBalance).toHaveBeenCalledTimes(2);
    });
  });
});
