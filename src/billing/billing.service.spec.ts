import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { BillingService, InsufficientFundsException } from './billing.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { TransactionType } from '@prisma/client';
import { TokenUsage } from './dto/token-usage.dto';
import { TransactionMetadata } from './dto/transaction-metadata.dto';
import { Decimal } from '@prisma/client/runtime/client';
import {
  BEDROCK_CLAUDE_HAIKU_5_5,
  BEDROCK_CLAUDE_SONNET_5_5,
} from '../models-config/providers/bedrock';

describe('BillingService', () => {
  let service: BillingService;
  let prismaService: any;
  let configService: any;
  let loggerService: any;

  const mockUser = {
    auth0_user_id: 'auth0|123456',
    balance_usd_cents: new Decimal(1000),
    subscription_balance_usd_cents: new Decimal(600),
    purchased_balance_usd_cents: new Decimal(400),
  };

  const mockLlmConfig = {
    costs: {
      openai: {
        'gpt-4o': {
          promptTokensPerDollar: 200000,
          completionTokensPerDollar: 66666,
        },
        'gpt-3.5-turbo': {
          promptTokensPerDollar: 1000000,
          completionTokensPerDollar: 500000,
        },
      },
      gemini: {
        'gemini-3-pro-preview': {
          promptTokensPerDollar: 10485760,
          completionTokensPerDollar: 2621440,
        },
      },
      chutes: {
        'zai-org/GLM-4.6': {
          promptTokensPerDollar: 5000000,
          completionTokensPerDollar: 2500000,
        },
      },
      bedrock: {
        'tiered-model': [
          {
            upTo: 100000,
            promptTokensPerDollar: 1000000,
            completionTokensPerDollar: 500000,
          },
          {
            upTo: Number.POSITIVE_INFINITY,
            promptTokensPerDollar: 200000,
            completionTokensPerDollar: 100000,
          },
        ],
        // The real model prices, to check them against the price list
        [BEDROCK_CLAUDE_HAIKU_5_5.id]: BEDROCK_CLAUDE_HAIKU_5_5.cost,
        [BEDROCK_CLAUDE_SONNET_5_5.id]: BEDROCK_CLAUDE_SONNET_5_5.cost,
      },
    },
  };

  const mockBillingConfig = {
    markupPercentage: 20,
    lowBalanceThresholdCents: 300,
    minimumBalanceCents: 0,
    fundingOptions: [
      { amountCents: 300, label: '$3' },
      { amountCents: 600, label: '$6' },
    ],
  };

  beforeEach(async () => {
    const mockPrismaService = {
      appUser: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      subscription: {
        update: jest.fn(),
      },
      transaction: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'llm') return mockLlmConfig;
        if (key === 'billing') return mockBillingConfig;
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

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BillingService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<BillingService>(BillingService);
    prismaService = module.get(PrismaService);
    configService = module.get(ConfigService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getBalance', () => {
    it('should return user balance successfully', async () => {
      prismaService.appUser.findUnique.mockResolvedValue(mockUser);

      const balance = await service.getBalance(mockUser.auth0_user_id);

      expect(balance.toNumber()).toBe(1000);
      expect(prismaService.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: mockUser.auth0_user_id },
        select: { balance_usd_cents: true },
      });
    });

    it('should throw NotFoundException when user does not exist', async () => {
      prismaService.appUser.findUnique.mockResolvedValue(null);

      await expect(service.getBalance('nonexistent-user')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return zero balance for new user', async () => {
      prismaService.appUser.findUnique.mockResolvedValue({
        auth0_user_id: 'auth0|newuser',
        balance_usd_cents: new Decimal(0),
      });

      const balance = await service.getBalance('auth0|newuser');

      expect(balance.toNumber()).toBe(0);
    });
  });

  describe('addBalance', () => {
    it('should add balance and create transaction record', async () => {
      const amountCents = 500;
      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents.plus(amountCents),
      };

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            create: jest.fn().mockResolvedValue({}),
          },
        };
        return callback(tx);
      });

      await service.addBalance(mockUser.auth0_user_id, amountCents);

      expect(prismaService.$transaction).toHaveBeenCalled();
    });

    it('should throw BadRequestException for negative amount', async () => {
      await expect(
        service.addBalance(mockUser.auth0_user_id, -100),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow zero amount for audit purposes', async () => {
      const amountCents = 0;
      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents,
      };

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            create: jest.fn().mockResolvedValue({}),
          },
        };
        return callback(tx);
      });

      await service.addBalance(mockUser.auth0_user_id, amountCents);

      expect(prismaService.$transaction).toHaveBeenCalled();
    });

    it('should add balance with purchase metadata', async () => {
      const amountCents = 1000;
      const metadata: TransactionMetadata = {
        description: 'One-time purchase',
        lemonSqueezyOrderId: 'order_123',
      };

      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents.plus(amountCents),
      };

      let capturedTransactionData: any;

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            findUnique: jest.fn().mockResolvedValue(null),
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((data) => {
              capturedTransactionData = data.data;
              return Promise.resolve({});
            }),
          },
        };
        return callback(tx);
      });

      await service.addBalance(mockUser.auth0_user_id, amountCents, metadata);

      expect(capturedTransactionData.auth0_user_id).toBe(
        mockUser.auth0_user_id,
      );
      expect(capturedTransactionData.type).toBe(TransactionType.PURCHASE);
      expect(capturedTransactionData.amount_cents.toNumber()).toBe(amountCents);
      expect(capturedTransactionData.balance_after_cents).toEqual(
        updatedUser.balance_usd_cents,
      );
      expect(capturedTransactionData.description).toBe(metadata.description);
      expect(capturedTransactionData.order_id).toBe(
        metadata.lemonSqueezyOrderId,
      );
    });

    it('should add balance with subscription metadata', async () => {
      const amountCents = 600;
      const metadata: TransactionMetadata = {
        description: 'Monthly subscription credits',
        lemonSqueezySubscriptionId: 'sub_123',
      };

      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents.plus(amountCents),
      };

      let capturedTransactionData: any;

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          subscription: {
            update: jest.fn().mockResolvedValue({}),
          },
          transaction: {
            findUnique: jest.fn().mockResolvedValue(null),
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((data) => {
              capturedTransactionData = data.data;
              return Promise.resolve({});
            }),
          },
        };
        return callback(tx);
      });

      await service.addBalance(mockUser.auth0_user_id, amountCents, metadata);

      expect(capturedTransactionData).toMatchObject({
        type: TransactionType.SUBSCRIPTION_CREDIT,
        subscription_id: metadata.lemonSqueezySubscriptionId,
      });
    });
  });

  describe('deductBalance', () => {
    it('locks the user row before it reads the balance, so two deductions never both pass the check', async () => {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        appUser: {
          findUnique: jest.fn().mockResolvedValue(mockUser),
          update: jest.fn().mockResolvedValue(mockUser),
        },
        transaction: { create: jest.fn().mockResolvedValue({}) },
      };
      prismaService.$transaction.mockImplementation(async (callback: any) =>
        callback(tx),
      );

      await service.deductBalance(mockUser.auth0_user_id, 10);

      const [strings, userId] = tx.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        string,
      ];
      expect(strings.join('?').replace(/\s+/g, ' ').trim()).toBe(
        'SELECT 1 FROM "identity_billing"."app_users" WHERE auth0_user_id = ? FOR NO KEY UPDATE',
      );
      expect(userId).toBe(mockUser.auth0_user_id);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.appUser.findUnique.mock.invocationCallOrder[0],
      );
    });

    it('should deduct balance and create transaction record', async () => {
      const amountCents = 300;
      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents.minus(amountCents),
      };

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(mockUser),
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            create: jest.fn().mockResolvedValue({}),
          },
        };
        return callback(tx);
      });

      await service.deductBalance(mockUser.auth0_user_id, amountCents);

      expect(prismaService.$transaction).toHaveBeenCalled();
    });

    it('should throw InsufficientFundsException when balance is too low', async () => {
      const amountCents = 2000; // More than available balance

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(mockUser),
          },
          subscription: {
            update: jest.fn().mockResolvedValue({}),
          },
          transaction: {
            create: jest.fn(),
          },
        };
        return callback(tx);
      });

      await expect(
        service.deductBalance(mockUser.auth0_user_id, amountCents),
      ).rejects.toThrow(InsufficientFundsException);
    });

    it('deductUpToBalance takes what is left, under the lock, when the balance is too low', async () => {
      let created: { amount_cents: Decimal; metadata: unknown } | undefined;
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        appUser: {
          findUnique: jest.fn().mockResolvedValue(mockUser),
          update: jest.fn().mockResolvedValue({
            ...mockUser,
            balance_usd_cents: new Decimal(0),
          }),
        },
        transaction: {
          create: jest.fn().mockImplementation(({ data }: any) => {
            created = data;
            return Promise.resolve({});
          }),
        },
      };
      prismaService.$transaction.mockImplementation(async (callback: any) =>
        callback(tx),
      );
      const balance = mockUser.balance_usd_cents;

      const taken = await service.deductUpToBalance(
        mockUser.auth0_user_id,
        balance.plus(500),
        { modelName: 'model-x' },
      );

      expect(taken.toString()).toBe(balance.toString());
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.appUser.findUnique.mock.invocationCallOrder[0],
      );
      expect(created?.amount_cents.toString()).toBe(
        balance.negated().toString(),
      );
      expect(created?.metadata).toMatchObject({
        requestedCents: balance.plus(500).toNumber(),
      });
    });

    it('should throw BadRequestException for negative amount', async () => {
      await expect(
        service.deductBalance(mockUser.auth0_user_id, -100),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow zero amount for audit purposes', async () => {
      const amountCents = 0;
      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents,
      };

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(mockUser),
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            create: jest.fn().mockResolvedValue({}),
          },
        };
        return callback(tx);
      });

      await service.deductBalance(mockUser.auth0_user_id, amountCents);

      expect(prismaService.$transaction).toHaveBeenCalled();
    });

    it('should deduct balance with agent usage metadata', async () => {
      const amountCents = 50;
      const metadata: TransactionMetadata = {
        description: 'Agent invocation cost',
        agentTaskId: 'task_123',
        sessionId: 'session_456',
        modelName: 'gpt-4o',
        promptTokens: 1000,
        completionTokens: 500,
      };

      const updatedUser = {
        ...mockUser,
        balance_usd_cents: mockUser.balance_usd_cents.minus(amountCents),
      };

      let capturedTransactionData: any;

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(mockUser),
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            create: jest.fn().mockImplementation((data) => {
              capturedTransactionData = data.data;
              return Promise.resolve({});
            }),
          },
        };
        return callback(tx);
      });

      await service.deductBalance(
        mockUser.auth0_user_id,
        amountCents,
        metadata,
      );

      expect(capturedTransactionData.auth0_user_id).toBe(
        mockUser.auth0_user_id,
      );
      expect(capturedTransactionData.type).toBe(TransactionType.DEDUCTION);
      expect(capturedTransactionData.amount_cents.toNumber()).toBe(
        -amountCents,
      ); // Negative for deductions
      expect(capturedTransactionData.balance_after_cents).toEqual(
        updatedUser.balance_usd_cents,
      );
      expect(capturedTransactionData.description).toBe(metadata.description);
      expect(capturedTransactionData.agent_task_id).toBe(metadata.agentTaskId);
      expect(capturedTransactionData.session_id).toBe(metadata.sessionId);
      expect(capturedTransactionData.metadata).toMatchObject({
        modelName: metadata.modelName,
        promptTokens: metadata.promptTokens,
        completionTokens: metadata.completionTokens,
      });
    });

    it('should merge metadata.extra into the transaction metadata without overriding fixed keys', async () => {
      const amountCents = 12;
      const metadata: TransactionMetadata = {
        description: 'Jobs For You: job matching',
        modelName: 'gpt-4o',
        promptTokens: 3000,
        completionTokens: 400,
        extra: {
          jobsMatched: 5,
          cachedJobs: 2,
          usageByModel: { 'gpt-4o': { promptTokens: 3000 } },
          modelName: 'spoofed-model',
          subscriptionDeduction: 999,
        },
      };

      let capturedTransactionData: any;

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(mockUser),
            update: jest.fn().mockResolvedValue({
              ...mockUser,
              balance_usd_cents: mockUser.balance_usd_cents.minus(amountCents),
            }),
          },
          transaction: {
            create: jest.fn().mockImplementation((data) => {
              capturedTransactionData = data.data;
              return Promise.resolve({});
            }),
          },
        };
        return callback(tx);
      });

      await service.deductBalance(
        mockUser.auth0_user_id,
        amountCents,
        metadata,
      );

      expect(capturedTransactionData.type).toBe(TransactionType.DEDUCTION);
      expect(capturedTransactionData.metadata).toEqual({
        jobsMatched: 5,
        cachedJobs: 2,
        usageByModel: { 'gpt-4o': { promptTokens: 3000 } },
        modelName: 'gpt-4o',
        promptTokens: 3000,
        completionTokens: 400,
        subscriptionDeduction: amountCents,
        purchasedDeduction: 0,
      });
    });

    describe('idempotency key', () => {
      const deductCapturing = async (
        metadata?: TransactionMetadata,
      ): Promise<any> => {
        let captured: any;
        prismaService.$transaction.mockImplementation(async (callback: any) =>
          callback({
            $queryRaw: jest.fn().mockResolvedValue([]),
            appUser: {
              findUnique: jest.fn().mockResolvedValue(mockUser),
              update: jest.fn().mockResolvedValue({
                ...mockUser,
                balance_usd_cents: mockUser.balance_usd_cents.minus(10),
              }),
            },
            transaction: {
              create: jest.fn().mockImplementation((args) => {
                captured = args.data;
                return Promise.resolve({});
              }),
            },
          }),
        );
        await service.deductBalance(mockUser.auth0_user_id, 10, metadata);
        return captured;
      };

      it('stores metadata.idempotencyKey on the DEDUCTION row', async () => {
        const data = await deductCapturing({
          description: 'Jobs For You: job matching',
          idempotencyKey: 'jobs-match-run:run-1',
        });

        expect(data.type).toBe(TransactionType.DEDUCTION);
        expect(data.idempotency_key).toBe('jobs-match-run:run-1');
      });

      it('leaves the key unset for a deduction without one, as agent usage', async () => {
        const data = await deductCapturing({
          description: 'AI agent usage',
          agentTaskId: 'task_123',
        });

        expect(data.idempotency_key).toBeUndefined();
        expect((await deductCapturing()).idempotency_key).toBeUndefined();
      });
    });

    it('should allow deducting exact balance amount', async () => {
      const amountCents = mockUser.balance_usd_cents;
      const updatedUser = {
        ...mockUser,
        balance_usd_cents: new Decimal(0),
      };

      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(mockUser),
            update: jest.fn().mockResolvedValue(updatedUser),
          },
          transaction: {
            create: jest.fn().mockResolvedValue({}),
          },
        };
        return callback(tx);
      });

      await service.deductBalance(mockUser.auth0_user_id, amountCents);

      expect(prismaService.$transaction).toHaveBeenCalled();
    });

    it('should throw NotFoundException when user does not exist', async () => {
      prismaService.$transaction.mockImplementation(async (callback: any) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          appUser: {
            findUnique: jest.fn().mockResolvedValue(null),
          },
        };
        return callback(tx);
      });

      await expect(
        service.deductBalance('nonexistent-user', 100),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('refundBalance', () => {
    // 1100 subscription + 500 purchased = 1600
    const refundUser = {
      balance_usd_cents: new Decimal(1600),
      subscription_balance_usd_cents: new Decimal(1100),
      purchased_balance_usd_cents: new Decimal(500),
    };

    function mockRefundTx(
      user: typeof refundUser | null = refundUser,
      existing: any = null,
    ) {
      const order: string[] = [];
      const tx = {
        $queryRaw: jest.fn().mockImplementation(() => {
          order.push('lock');
          return Promise.resolve([]);
        }),
        appUser: {
          findUnique: jest.fn().mockResolvedValue(user),
          update: jest.fn().mockImplementation(({ data }: any) => {
            order.push('update');
            return Promise.resolve({
              balance_usd_cents: user!.balance_usd_cents.minus(
                data.balance_usd_cents.decrement,
              ),
            });
          }),
        },
        subscription: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        transaction: {
          findUnique: jest.fn().mockResolvedValue(existing),
          create: jest.fn().mockImplementation(({ data }: any) => {
            order.push('create');
            return Promise.resolve({ id: 'refund-tx', ...data });
          }),
        },
      };
      prismaService.$transaction.mockImplementation(async (callback: any) =>
        callback(tx),
      );
      return { tx, order };
    }

    it('should process refund and create REFUND transaction', async () => {
      const { tx } = mockRefundTx();

      const result = await service.refundBalance(mockUser.auth0_user_id, 300, {
        description: 'Refund for order_123',
        lemonSqueezyOrderId: 'order_123',
        idempotencyKey: 'refund:order_123',
      });

      const data = tx.transaction.create.mock.calls[0][0].data;
      expect(result.created).toBe(true);
      expect(result.refundedCents.toNumber()).toBe(300);
      expect(data.auth0_user_id).toBe(mockUser.auth0_user_id);
      expect(data.type).toBe(TransactionType.REFUND);
      expect(data.amount_cents.toNumber()).toBe(-300); // Negative for refunds
      expect(data.balance_after_cents.toNumber()).toBe(1300);
      expect(data.description).toBe('Refund for order_123');
      expect(data.idempotency_key).toBe('refund:order_123');
      // order_id is unique and held by the purchase row
      expect(data.order_id).toBeUndefined();
      expect(data.metadata.requestedCents).toBeUndefined();
    });

    it('should take from the purchased bucket only without a subscription id', async () => {
      const { tx } = mockRefundTx();

      await service.refundBalance(mockUser.auth0_user_id, 300, {
        idempotencyKey: 'refund:purchase',
      });

      const data = tx.appUser.update.mock.calls[0][0].data;
      expect(data.balance_usd_cents).toEqual({ decrement: new Decimal(300) });
      expect(data.purchased_balance_usd_cents).toEqual({
        decrement: new Decimal(300),
      });
      expect(data.subscription_balance_usd_cents).toBeUndefined();
      expect(tx.subscription.updateMany).not.toHaveBeenCalled();
    });

    it('should take from the subscription bucket only with a subscription id', async () => {
      const { tx } = mockRefundTx();

      await service.refundBalance(mockUser.auth0_user_id, 1000, {
        lemonSqueezySubscriptionId: 'sub_123',
        idempotencyKey: 'refund:sub',
      });

      const data = tx.appUser.update.mock.calls[0][0].data;
      expect(data.balance_usd_cents).toEqual({ decrement: new Decimal(1000) });
      expect(data.subscription_balance_usd_cents).toEqual({
        decrement: new Decimal(1000),
      });
      expect(data.purchased_balance_usd_cents).toBeUndefined();
      expect(tx.subscription.updateMany).toHaveBeenCalledWith({
        where: { subscription_id: 'sub_123' },
        data: {
          current_period_credits_cents: { decrement: new Decimal(1000) },
        },
      });
      expect(tx.transaction.create.mock.calls[0][0].data.subscription_id).toBe(
        'sub_123',
      );
    });

    it('should cap a refund larger than the bucket at the bucket', async () => {
      const { tx } = mockRefundTx();

      const result = await service.refundBalance(mockUser.auth0_user_id, 900, {
        idempotencyKey: 'refund:capped',
      });

      const data = tx.transaction.create.mock.calls[0][0].data;
      expect(result.created).toBe(true);
      expect(result.refundedCents.toNumber()).toBe(500);
      expect(data.amount_cents.toNumber()).toBe(-500);
      expect(data.metadata.requestedCents).toBe(900);
      expect(loggerService.warn).toHaveBeenCalled();
    });

    it('should record a zero REFUND row when the bucket is empty', async () => {
      const { tx } = mockRefundTx({
        balance_usd_cents: new Decimal(500),
        subscription_balance_usd_cents: new Decimal(0),
        purchased_balance_usd_cents: new Decimal(500),
      });

      const result = await service.refundBalance(mockUser.auth0_user_id, 700, {
        lemonSqueezySubscriptionId: 'sub_123',
        idempotencyKey: 'refund:empty',
      });

      const data = tx.transaction.create.mock.calls[0][0].data;
      expect(result.created).toBe(true);
      expect(result.refundedCents.toNumber()).toBe(0);
      expect(data.type).toBe(TransactionType.REFUND);
      expect(data.amount_cents.isZero()).toBe(true);
      expect(data.idempotency_key).toBe('refund:empty');
      expect(data.metadata.requestedCents).toBe(700);
      expect(tx.subscription.updateMany).not.toHaveBeenCalled();
    });

    it('should return created false and change nothing for an existing idempotency key', async () => {
      const existing = { id: 'old-refund', type: TransactionType.REFUND };
      const { tx } = mockRefundTx(refundUser, existing);

      const result = await service.refundBalance(mockUser.auth0_user_id, 300, {
        idempotencyKey: 'refund:dup',
      });

      expect(tx.transaction.findUnique).toHaveBeenCalledWith({
        where: { idempotency_key: 'refund:dup' },
      });
      expect(result.created).toBe(false);
      expect(result.refundedCents.toNumber()).toBe(0);
      expect(result.transaction).toBe(existing);
      expect(tx.appUser.update).not.toHaveBeenCalled();
      expect(tx.subscription.updateMany).not.toHaveBeenCalled();
      expect(tx.transaction.create).not.toHaveBeenCalled();
    });

    it('should return created false on a unique violation', async () => {
      prismaService.$transaction.mockRejectedValue({ code: 'P2002' });

      const result = await service.refundBalance(mockUser.auth0_user_id, 300, {
        idempotencyKey: 'refund:race',
      });

      expect(result.created).toBe(false);
      expect(result.refundedCents.toNumber()).toBe(0);
    });

    it('should lock the user row before updating', async () => {
      const { order } = mockRefundTx();

      await service.refundBalance(mockUser.auth0_user_id, 300, {
        idempotencyKey: 'refund:lock',
      });

      expect(order).toEqual(['lock', 'update', 'create']);
    });

    it('should throw BadRequestException for negative amount', async () => {
      await expect(
        service.refundBalance(mockUser.auth0_user_id, -100, {
          idempotencyKey: 'refund:negative',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when user does not exist', async () => {
      mockRefundTx(null);

      await expect(
        service.refundBalance('nonexistent-user', 100, {
          idempotencyKey: 'refund:missing',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('checkSufficientBalance', () => {
    it('should return true when user has sufficient balance', async () => {
      prismaService.appUser.findUnique.mockResolvedValue(mockUser);

      const result = await service.checkSufficientBalance(
        mockUser.auth0_user_id,
        500,
      );

      expect(result).toBe(true);
    });

    it('should return false when user has insufficient balance', async () => {
      prismaService.appUser.findUnique.mockResolvedValue(mockUser);

      const result = await service.checkSufficientBalance(
        mockUser.auth0_user_id,
        2000,
      );

      expect(result).toBe(false);
    });

    it('should return true when checking exact balance amount', async () => {
      prismaService.appUser.findUnique.mockResolvedValue(mockUser);

      const result = await service.checkSufficientBalance(
        mockUser.auth0_user_id,
        mockUser.balance_usd_cents,
      );

      expect(result).toBe(true);
    });

    it('should return true when checking zero amount', async () => {
      prismaService.appUser.findUnique.mockResolvedValue(mockUser);

      const result = await service.checkSufficientBalance(
        mockUser.auth0_user_id,
        0,
      );

      expect(result).toBe(true);
    });
  });

  describe('calculateCostInCents', () => {
    it('should calculate cost for GPT-4o model', async () => {
      const usage: TokenUsage = {
        model: 'gpt-4o',
        promptTokens: 1000,
        completionTokens: 500,
      };

      const cost = await service.calculateCostInCents(usage);

      // Base cost: (1000/200000) + (500/66666) = 0.005 + 0.0075 = 0.0125 dollars
      // With 20% markup: 0.0125 * 1.2 = 0.015 dollars = 1.5 cents (fractional)
      expect(cost.toNumber()).toBe(1.5);
    });

    it('should calculate cost for GPT-3.5-turbo model', async () => {
      const usage: TokenUsage = {
        model: 'gpt-3.5-turbo',
        promptTokens: 10000,
        completionTokens: 5000,
      };

      const cost = await service.calculateCostInCents(usage);

      // Base cost: (10000/1000000) + (5000/500000) = 0.01 + 0.01 = 0.02 dollars
      // With 20% markup: 0.02 * 1.2 = 0.024 dollars = 2.4 cents (fractional)
      expect(cost.toNumber()).toBe(2.4);
    });

    it('should calculate cost for Gemini model', async () => {
      const usage: TokenUsage = {
        model: 'gemini-3-pro-preview',
        promptTokens: 50000,
        completionTokens: 25000,
      };

      const cost = await service.calculateCostInCents(usage);

      // Base cost: (50000/10485760) + (25000/2621440) = 0.00477 + 0.00953 = 0.0143 dollars
      // With 20% markup: 0.0143 * 1.2 = 0.01716 dollars = 1.7166 cents (fractional, rounded to 4 decimals)
      expect(cost.toNumber()).toBeCloseTo(1.7166, 4);
    });

    it('should calculate cost for Chutes model', async () => {
      const usage: TokenUsage = {
        model: 'zai-org/GLM-4.6',
        promptTokens: 100000,
        completionTokens: 50000,
      };

      const cost = await service.calculateCostInCents(usage);

      // Base cost: (100000/5000000) + (50000/2500000) = 0.02 + 0.02 = 0.04 dollars
      // With 20% markup: 0.04 * 1.2 = 0.048 dollars = 4.8 cents (fractional)
      expect(cost.toNumber()).toBe(4.8);
    });

    it('should use fallback cost for unknown model', async () => {
      const usage: TokenUsage = {
        model: 'unknown-model',
        promptTokens: 1000,
        completionTokens: 500,
      };

      const cost = await service.calculateCostInCents(usage);

      // Should use GPT-4 fallback pricing
      // Base cost: (1000/200000) + (500/66666) = 0.005 + 0.0075 = 0.0125 dollars
      // With 20% markup: 0.0125 * 1.2 = 0.015 dollars = 1.5 cents (fractional)
      expect(cost.toNumber()).toBe(1.5);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'No cost information found for model: unknown-model',
        ),
      );
    });

    it('logs both debug lines of a calculation by default', () => {
      service.calculateCostInCents({
        model: 'gpt-4o',
        promptTokens: 1000,
        completionTokens: 500,
      });

      expect(loggerService.debug).toHaveBeenCalledTimes(2);
    });

    it('logs no debug line for a quiet calculation, but still warns about a missing price', () => {
      const quiet = service.calculateCostInCents(
        { model: 'gpt-4o', promptTokens: 1000, completionTokens: 500 },
        { quiet: true },
      );
      service.calculateCostInCents(
        { model: 'unknown-model', promptTokens: 1000, completionTokens: 500 },
        { quiet: true },
      );

      expect(quiet.toNumber()).toBe(1.5);
      expect(loggerService.debug).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'No cost information found for model: unknown-model',
        ),
      );
    });

    it('should handle fractional cents accurately', async () => {
      const usage: TokenUsage = {
        model: 'gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
      };

      const cost = await service.calculateCostInCents(usage);

      // Base cost: (100/200000) + (50/66666) = 0.0005 + 0.00075 = 0.00125 dollars
      // With 20% markup: 0.00125 * 1.2 = 0.0015 dollars = 0.15 cents (fractional)
      expect(cost.toNumber()).toBe(0.15);
    });

    it('should handle zero token usage', async () => {
      const usage: TokenUsage = {
        model: 'gpt-4o',
        promptTokens: 0,
        completionTokens: 0,
      };

      const cost = await service.calculateCostInCents(usage);

      expect(cost.toNumber()).toBe(0);
    });

    it('should handle large token counts', async () => {
      const usage: TokenUsage = {
        model: 'gpt-4o',
        promptTokens: 1000000, // 1M tokens
        completionTokens: 500000, // 500K tokens
      };

      const cost = await service.calculateCostInCents(usage);

      // Base cost: (1000000/200000) + (500000/66666) = 5 + 7.500075 = 12.500075 dollars
      // With 20% markup: 12.500075 * 1.2 = 15.00009 dollars = 1500.009 cents (fractional, rounded to 4 decimals)
      expect(cost.toNumber()).toBeCloseTo(1500.009, 3);
    });

    describe('prompt cache tokens', () => {
      it('bills Sonnet 5.5 cache reads at $0.11 / 1M, 0.05x its input price', () => {
        const cost = service.calculateCostInCents({
          model: BEDROCK_CLAUDE_SONNET_5_5.id,
          promptTokens: 0,
          completionTokens: 0,
          cacheReadTokens: 10000,
        });

        // Base cost: 10000 * $0.11 / 1M = $0.0011 (as input: $0.022)
        // With 20% markup: $0.00132 = 0.132 cents
        expect(cost.toNumber()).toBe(0.132);
      });

      it('bills Sonnet 5.5 cache writes at $2.75 / 1M', () => {
        const cost = service.calculateCostInCents({
          model: BEDROCK_CLAUDE_SONNET_5_5.id,
          promptTokens: 0,
          completionTokens: 0,
          cacheWriteTokens: 10000,
        });

        // Base cost: 10000 * $2.75 / 1M = $0.0275
        // With 20% markup: $0.033 = 3.3 cents
        expect(cost.toNumber()).toBe(3.3);
      });

      it('bills Haiku 5.5 at the short-context cache prices while the whole input fits in 100k', () => {
        const cost = service.calculateCostInCents({
          model: BEDROCK_CLAUDE_HAIKU_5_5.id,
          promptTokens: 1000,
          completionTokens: 0,
          cacheReadTokens: 50000,
          cacheWriteTokens: 4000,
        });

        // 55,000 input tokens: short-context prices
        // Base cost: 1000 * $0.11 / 1M + 50000 * $0.011 / 1M + 4000 * $0.1375 / 1M
        //   = $0.00011 + $0.00055 + $0.00055 = $0.00121
        // With 20% markup: $0.001452 = 0.1452 cents
        expect(cost.toNumber()).toBe(0.1452);
      });

      it('bills Haiku 5.5 at the long-context cache prices once prompt plus cache passes 100k', () => {
        const cost = service.calculateCostInCents({
          model: BEDROCK_CLAUDE_HAIKU_5_5.id,
          promptTokens: 1000,
          completionTokens: 0,
          cacheReadTokens: 99500,
          cacheWriteTokens: 2000,
        });

        // 102,500 input tokens (the prompt alone is 1,000): long-context prices
        // Base cost: 1000 * $0.55 / 1M + 99500 * $0.055 / 1M + 2000 * $0.6875 / 1M
        //   = $0.00055 + $0.0054725 + $0.001375 = $0.0073975
        // With 20% markup: $0.008877 = 0.8877 cents
        expect(cost.toNumber()).toBe(0.8877);
      });

      it('bills cache reads at the full prompt rate for a model without cache prices', () => {
        const cost = service.calculateCostInCents({
          model: 'gpt-4o',
          promptTokens: 1000,
          completionTokens: 0,
          cacheReadTokens: 10000,
        });

        // Base cost: (1000 + 10000) / 200000 = $0.055
        // With 20% markup: $0.066 = 6.6 cents
        expect(cost.toNumber()).toBe(6.6);
      });

      it('bills cache writes at 1.25x the prompt rate for a model without cache prices', () => {
        const cost = service.calculateCostInCents({
          model: 'gpt-4o',
          promptTokens: 0,
          completionTokens: 0,
          cacheWriteTokens: 8000,
        });

        // Base cost: (8000 * 1.25) / 200000 = $0.05
        // With 20% markup: $0.06 = 6 cents
        expect(cost.toNumber()).toBe(6);
      });

      it('picks the tier by the whole input, cached tokens included', () => {
        const cost = service.calculateCostInCents({
          model: 'tiered-model',
          promptTokens: 1000,
          completionTokens: 0,
          cacheReadTokens: 99500,
        });

        // 100,500 input tokens are past the 100,000 tier: upper tier rate,
        // which has no cache price, so reads bill at it in full
        // Base cost: (1000 + 99500) / 200000 = $0.5025
        // With 20% markup: $0.603 = 60.3 cents
        expect(cost.toNumber()).toBe(60.3);
      });

      it('keeps the lower tier while the whole input fits in it', () => {
        const cost = service.calculateCostInCents({
          model: 'tiered-model',
          promptTokens: 1000,
          completionTokens: 0,
          cacheReadTokens: 50000,
          cacheWriteTokens: 4000,
        });

        // 55,000 input tokens: lower tier rate
        // Base cost: (1000 + 50000 + 4000 * 1.25) / 1000000 = $0.056
        // With 20% markup: $0.0672 = 6.72 cents
        expect(cost.toNumber()).toBe(6.72);
      });

      it('bills fallback cache reads at its prompt rate and writes at 1.25x it', () => {
        const cost = service.calculateCostInCents({
          model: 'unknown-model',
          promptTokens: 0,
          completionTokens: 0,
          cacheReadTokens: 10000,
          cacheWriteTokens: 800,
        });

        // Fallback prompt rate 200000 tokens/$, no cache prices:
        // Base cost: (10000 + 800 * 1.25) / 200000 = $0.055
        // With 20% markup: $0.066 = 6.6 cents
        expect(cost.toNumber()).toBe(6.6);
      });
    });
  });

  describe('getTransactionHistory', () => {
    const mockTransactions = [
      {
        id: 'txn_1',
        auth0_user_id: mockUser.auth0_user_id,
        type: TransactionType.PURCHASE,
        amount_cents: new Decimal(1000),
        balance_after_cents: new Decimal(1000),
        description: 'One-time purchase',
        order_id: 'order_1',
        subscription_id: null,
        agent_task_id: null,
        session_id: null,
        metadata: null,
        created_at: new Date('2024-01-01'),
      },
      {
        id: 'txn_2',
        auth0_user_id: mockUser.auth0_user_id,
        type: TransactionType.DEDUCTION,
        amount_cents: new Decimal(-50),
        balance_after_cents: new Decimal(950),
        description: 'Agent usage',
        order_id: null,
        subscription_id: null,
        agent_task_id: 'task_1',
        session_id: 'session_1',
        metadata: {
          modelName: 'gpt-4o',
          promptTokens: 1000,
          completionTokens: 500,
        },
        created_at: new Date('2024-01-02'),
      },
    ];

    it('should return transaction history with default pagination', async () => {
      prismaService.transaction.findMany.mockResolvedValue(mockTransactions);

      const result = await service.getTransactionHistory(
        mockUser.auth0_user_id,
      );

      expect(result).toEqual([
        { ...mockTransactions[0], category: 'CREDIT' },
        { ...mockTransactions[1], category: 'DEDUCTION' },
      ]);
      expect(prismaService.transaction.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: mockUser.auth0_user_id },
        orderBy: { created_at: 'desc' },
        take: 50,
        skip: 0,
      });
    });

    it('should return transaction history with custom limit and offset', async () => {
      prismaService.transaction.findMany.mockResolvedValue([
        mockTransactions[0],
      ]);

      const result = await service.getTransactionHistory(
        mockUser.auth0_user_id,
        10,
        5,
      );

      expect(result).toHaveLength(1);
      expect(prismaService.transaction.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: mockUser.auth0_user_id },
        orderBy: { created_at: 'desc' },
        take: 10,
        skip: 5,
      });
    });

    it('should filter by transaction type', async () => {
      const deductionTransactions = [mockTransactions[1]];
      prismaService.transaction.findMany.mockResolvedValue(
        deductionTransactions,
      );

      const result = await service.getTransactionHistory(
        mockUser.auth0_user_id,
        50,
        0,
        'DEDUCTION',
      );

      expect(result).toEqual([
        { ...mockTransactions[1], category: 'DEDUCTION' },
      ]);
      expect(prismaService.transaction.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: mockUser.auth0_user_id,
          amount_cents: { lt: 0 },
        },
        orderBy: { created_at: 'desc' },
        take: 50,
        skip: 0,
      });
    });

    it('should filter by date range', async () => {
      const startDate = new Date('2024-01-01');
      const endDate = new Date('2024-01-31');

      prismaService.transaction.findMany.mockResolvedValue(mockTransactions);

      await service.getTransactionHistory(
        mockUser.auth0_user_id,
        50,
        0,
        undefined,
        startDate,
        endDate,
      );

      expect(prismaService.transaction.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: mockUser.auth0_user_id,
          created_at: {
            gte: startDate,
            lte: endDate,
          },
        },
        orderBy: { created_at: 'desc' },
        take: 50,
        skip: 0,
      });
    });

    it('should return empty array when no transactions exist', async () => {
      prismaService.transaction.findMany.mockResolvedValue([]);

      const result = await service.getTransactionHistory(
        mockUser.auth0_user_id,
      );

      expect(result).toEqual([]);
    });
  });

  describe('renewSubscriptionCredits', () => {
    const metadata = {
      description: 'Monthly subscription credits',
      lemonSqueezySubscriptionId: 'sub-1',
      idempotencyKey: 'subscription:sub-1:monthly:2026-11-01T00:00:00.000Z',
    };

    // A user with 400 purchased and 600 subscription credits left over
    function mockPeriodTransaction(existing: unknown = null) {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        appUser: {
          findUnique: jest.fn().mockResolvedValue(mockUser),
          update: jest.fn().mockImplementation(({ data }: any) =>
            Promise.resolve({
              ...mockUser,
              balance_usd_cents: data.balance_usd_cents,
            }),
          ),
        },
        subscription: { update: jest.fn().mockResolvedValue({}) },
        transaction: {
          findUnique: jest.fn().mockResolvedValue(existing),
          create: jest.fn().mockResolvedValue({}),
        },
      };
      prismaService.$transaction.mockImplementation((cb: any) => cb(tx));
      return tx;
    }

    it('replaces the leftover subscription credits with the plan credits', async () => {
      const tx = mockPeriodTransaction();

      const result = await service.renewSubscriptionCredits(
        mockUser.auth0_user_id,
        1000,
        metadata,
      );

      expect(result.created).toBe(true);
      expect(result.expiredCents.toString()).toBe('600');
      const update = tx.appUser.update.mock.calls[0][0].data;
      // 400 purchased + exactly the plan's 1000, not 400 + 600 + 1000
      expect(update.balance_usd_cents.toString()).toBe('1400');
      expect(update.subscription_balance_usd_cents.toString()).toBe('1000');
      expect(update).not.toHaveProperty('purchased_balance_usd_cents');
    });

    it('logs the expired credits and the new grant', async () => {
      const tx = mockPeriodTransaction();

      await service.renewSubscriptionCredits(
        mockUser.auth0_user_id,
        1000,
        metadata,
      );

      const rows = tx.transaction.create.mock.calls.map((c: any) => c[0].data);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        type: TransactionType.ADJUSTMENT,
        subscription_id: 'sub-1',
      });
      expect(rows[0].amount_cents.toString()).toBe('-600');
      expect(rows[0].balance_after_cents.toString()).toBe('400');
      expect(rows[1]).toMatchObject({
        type: TransactionType.SUBSCRIPTION_CREDIT,
        idempotency_key: metadata.idempotencyKey,
      });
      expect(rows[1].amount_cents.toString()).toBe('1000');
      expect(rows[1].balance_after_cents.toString()).toBe('1400');
    });

    it('does not log an expiry when no subscription credits are left', async () => {
      const tx = mockPeriodTransaction();
      tx.appUser.findUnique.mockResolvedValue({
        ...mockUser,
        balance_usd_cents: new Decimal(400),
        subscription_balance_usd_cents: new Decimal(0),
      });

      await service.renewSubscriptionCredits(
        mockUser.auth0_user_id,
        1000,
        metadata,
      );

      expect(tx.transaction.create).toHaveBeenCalledTimes(1);
      expect(tx.transaction.create.mock.calls[0][0].data.type).toBe(
        TransactionType.SUBSCRIPTION_CREDIT,
      );
    });

    it('skips a period that was already granted', async () => {
      const tx = mockPeriodTransaction({ id: 'existing' });

      const result = await service.renewSubscriptionCredits(
        mockUser.auth0_user_id,
        1000,
        metadata,
      );

      expect(result.created).toBe(false);
      expect(tx.appUser.update).not.toHaveBeenCalled();
      expect(tx.transaction.create).not.toHaveBeenCalled();
    });
  });

  describe('InsufficientFundsException', () => {
    it('should create exception with correct details', () => {
      const requiredCents = 1000;
      const availableCents = 500;

      const exception = new InsufficientFundsException(
        requiredCents,
        availableCents,
      );

      const response = exception.getResponse() as any;

      expect(exception.getStatus()).toBe(402); // PAYMENT_REQUIRED
      expect(response.message).toBe('Insufficient funds');
      expect(response.error).toBe('InsufficientFunds');
      expect(response.code).toBe('INSUFFICIENT_FUNDS');
      expect(response.details).toEqual({
        requiredCents,
        availableCents,
        shortfallCents: 500,
      });
    });
  });
});

describe('BillingService markup', () => {
  const serviceWith = (markupPercentage?: number) =>
    new BillingService(
      {} as never,
      {
        get: (key: string) =>
          key === 'billing' ? { markupPercentage } : undefined,
      } as never,
      { log: jest.fn(), debug: jest.fn(), warn: jest.fn() } as never,
    );
  const usage: TokenUsage = {
    model: 'gpt-4o',
    promptTokens: 200000,
    completionTokens: 0,
  };

  it('prices at cost when the markup is configured as 0', async () => {
    // The fallback price is 200000 prompt tokens per dollar: $1, 100 cents
    const cost = await serviceWith(0).calculateCostInCents(usage);

    expect(cost.toNumber()).toBe(100);
  });

  it('adds 20 percent when no markup is configured', async () => {
    const cost = await serviceWith(undefined).calculateCostInCents(usage);

    expect(cost.toNumber()).toBe(120);
  });
});
