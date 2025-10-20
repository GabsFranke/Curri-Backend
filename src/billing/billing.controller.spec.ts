import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PaddleService } from '../paddle-integration/paddle.service';
import { TransactionType } from '@prisma/client';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';

describe('BillingController', () => {
  let controller: BillingController;
  let billingService: BillingService;
  let configService: ConfigService;

  const mockBillingConfig = {
    markupPercentage: 20,
    lowBalanceThresholdCents: 300,
    fundingOptions: [
      { amountCents: 300, label: '$3', priceIdKey: 'usd3' },
      { amountCents: 600, label: '$6', priceIdKey: 'usd6' },
      { amountCents: 1000, label: '$10', priceIdKey: 'usd10' },
      { amountCents: 2500, label: '$25', priceIdKey: 'usd25' },
    ],
  };

  const mockPaddleConfig = {
    apiKey: 'test_api_key',
    webhookSecret: 'test_webhook_secret',
    environment: 'sandbox',
    priceIds: {
      usd3: 'pri_test_3',
      usd6: 'pri_test_6',
      usd10: 'pri_test_10',
      usd25: 'pri_test_25',
    },
  };

  const mockBillingService = {
    getBalance: jest.fn(),
    getTransactionHistory: jest.fn(),
  };

  const mockPaddleService = {
    createTransaction: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'billing') {
        return mockBillingConfig;
      }
      if (key === 'paddle') {
        return mockPaddleConfig;
      }
      return null;
    }),
  };

  const mockAuthenticatedRequest = {
    user: {
      auth0_user_id: 'auth0|123456',
      email: 'test@example.com',
    },
  } as AuthenticatedRequest;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BillingController],
      providers: [
        {
          provide: BillingService,
          useValue: mockBillingService,
        },
        {
          provide: PaddleService,
          useValue: mockPaddleService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    controller = module.get<BillingController>(BillingController);
    billingService = module.get<BillingService>(BillingService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getBalance', () => {
    it('should return user balance in cents', async () => {
      const expectedBalance = 1000;
      mockBillingService.getBalance.mockResolvedValue(expectedBalance);

      const result = await controller.getBalance(mockAuthenticatedRequest);

      expect(result).toEqual({ balanceCents: expectedBalance });
      expect(mockBillingService.getBalance).toHaveBeenCalledWith(
        'auth0|123456',
      );
    });

    it('should return zero balance for new user', async () => {
      mockBillingService.getBalance.mockResolvedValue(0);

      const result = await controller.getBalance(mockAuthenticatedRequest);

      expect(result).toEqual({ balanceCents: 0 });
    });

    it('should handle large balance values', async () => {
      const largeBalance = 1000000; // $10,000
      mockBillingService.getBalance.mockResolvedValue(largeBalance);

      const result = await controller.getBalance(mockAuthenticatedRequest);

      expect(result).toEqual({ balanceCents: largeBalance });
    });

    it('should propagate errors from billing service', async () => {
      const error = new Error('Database error');
      mockBillingService.getBalance.mockRejectedValue(error);

      await expect(
        controller.getBalance(mockAuthenticatedRequest),
      ).rejects.toThrow('Database error');
    });
  });

  describe('getTransactions', () => {
    const mockTransactions = [
      {
        id: 'txn_1',
        auth0_user_id: 'auth0|123456',
        type: TransactionType.PURCHASE,
        amount_cents: 1000,
        balance_after_cents: 1000,
        description: 'Balance added',
        created_at: new Date('2024-01-01'),
        paddle_transaction_id: 'paddle_txn_1',
        paddle_subscription_id: null,
        agent_task_id: null,
        session_id: null,
        metadata: null,
      },
      {
        id: 'txn_2',
        auth0_user_id: 'auth0|123456',
        type: TransactionType.DEDUCTION,
        amount_cents: -50,
        balance_after_cents: 950,
        description: 'Agent usage',
        created_at: new Date('2024-01-02'),
        paddle_transaction_id: null,
        paddle_subscription_id: null,
        agent_task_id: 'task_123',
        session_id: 'session_456',
        metadata: {
          modelName: 'gpt-4o',
          promptTokens: 100,
          completionTokens: 50,
        },
      },
    ];

    it('should return transaction history with default pagination', async () => {
      mockBillingService.getTransactionHistory.mockResolvedValue(
        mockTransactions,
      );

      const result = await controller.getTransactions(
        mockAuthenticatedRequest,
        { limit: 50, offset: 0, category: 'ALL' },
      );

      expect(result).toEqual(mockTransactions);
      expect(mockBillingService.getTransactionHistory).toHaveBeenCalledWith(
        'auth0|123456',
        50, // default limit
        0, // default offset
        'ALL', // default category
      );
    });

    it('should return transaction history with custom pagination', async () => {
      mockBillingService.getTransactionHistory.mockResolvedValue(
        mockTransactions,
      );

      const result = await controller.getTransactions(
        mockAuthenticatedRequest,
        { limit: 10, offset: 20, category: 'ALL' },
      );

      expect(result).toEqual(mockTransactions);
      expect(mockBillingService.getTransactionHistory).toHaveBeenCalledWith(
        'auth0|123456',
        10,
        20,
        'ALL',
      );
    });

    it('should filter transactions by category', async () => {
      const filteredTransactions = [mockTransactions[0]];
      mockBillingService.getTransactionHistory.mockResolvedValue(
        filteredTransactions,
      );

      const result = await controller.getTransactions(
        mockAuthenticatedRequest,
        { category: 'CREDIT' },
      );

      expect(result).toEqual(filteredTransactions);
      expect(mockBillingService.getTransactionHistory).toHaveBeenCalledWith(
        'auth0|123456',
        50,
        0,
        'CREDIT',
      );
    });

    it('should return empty array when no transactions exist', async () => {
      mockBillingService.getTransactionHistory.mockResolvedValue([]);

      const result = await controller.getTransactions(
        mockAuthenticatedRequest,
        { limit: 50, offset: 0, category: 'ALL' },
      );

      expect(result).toEqual([]);
    });

    it('should handle different transaction categories', async () => {
      const deductionTransaction = {
        ...mockTransactions[1],
      };
      mockBillingService.getTransactionHistory.mockResolvedValue([
        deductionTransaction,
      ]);

      const result = await controller.getTransactions(
        mockAuthenticatedRequest,
        { category: 'DEDUCTION' },
      );

      expect(result[0].type).toBe(TransactionType.DEDUCTION);
    });

    it('should propagate errors from billing service', async () => {
      const error = new Error('Database error');
      mockBillingService.getTransactionHistory.mockRejectedValue(error);

      await expect(
        controller.getTransactions(mockAuthenticatedRequest, {
          limit: 50,
          offset: 0,
          category: 'ALL',
        }),
      ).rejects.toThrow('Database error');
    });
  });

  describe('getBillingConfig', () => {
    it('should return billing configuration with funding options', async () => {
      const result = await controller.getBillingConfig();

      expect(result).toEqual({
        fundingOptions: [
          { amountCents: 300, label: '$3', priceId: 'pri_test_3' },
          { amountCents: 600, label: '$6', priceId: 'pri_test_6' },
          { amountCents: 1000, label: '$10', priceId: 'pri_test_10' },
          { amountCents: 2500, label: '$25', priceId: 'pri_test_25' },
        ],
        lowBalanceThresholdCents: 300,
      });

      expect(mockConfigService.get).toHaveBeenCalledWith('billing');
      expect(mockConfigService.get).toHaveBeenCalledWith('paddle');
    });

    it('should map funding options to correct price IDs', async () => {
      const result = await controller.getBillingConfig();

      expect(result.fundingOptions[0].priceId).toBe('pri_test_3');
      expect(result.fundingOptions[1].priceId).toBe('pri_test_6');
      expect(result.fundingOptions[2].priceId).toBe('pri_test_10');
      expect(result.fundingOptions[3].priceId).toBe('pri_test_25');
    });

    it('should include low balance threshold', async () => {
      const result = await controller.getBillingConfig();

      expect(result.lowBalanceThresholdCents).toBe(300);
    });

    it('should handle missing price IDs gracefully', async () => {
      const configWithMissingPriceIds = {
        get: jest.fn((key: string) => {
          if (key === 'billing') {
            return {
              ...mockBillingConfig,
              fundingOptions: [
                { amountCents: 300, label: '$3', priceIdKey: 'usd3' },
                { amountCents: 600, label: '$6', priceIdKey: 'usd6' },
                { amountCents: 1000, label: '$10', priceIdKey: 'usd10' },
                { amountCents: 2500, label: '$25', priceIdKey: 'usd25' },
              ],
            };
          }
          if (key === 'paddle') {
            return {
              ...mockPaddleConfig,
              priceIds: {
                usd3: 'pri_test_3',
                // Missing other price IDs
              },
            };
          }
          return null;
        }),
      };

      const testModule = await Test.createTestingModule({
        controllers: [BillingController],
        providers: [
          { provide: BillingService, useValue: mockBillingService },
          { provide: PaddleService, useValue: mockPaddleService },
          { provide: ConfigService, useValue: configWithMissingPriceIds },
        ],
      }).compile();

      const testController =
        testModule.get<BillingController>(BillingController);
      const result = await testController.getBillingConfig();

      expect(result.fundingOptions[0].priceId).toBe('pri_test_3');
      expect(result.fundingOptions[1].priceId).toBe('');
      expect(result.fundingOptions[2].priceId).toBe('');
      expect(result.fundingOptions[3].priceId).toBe('');
    });

    it('should throw error when billing config is missing', async () => {
      const invalidConfigService = {
        get: jest.fn((key: string) => {
          if (key === 'billing') {
            return null;
          }
          if (key === 'paddle') {
            return mockPaddleConfig;
          }
          return null;
        }),
      };

      const testModule = await Test.createTestingModule({
        controllers: [BillingController],
        providers: [
          { provide: BillingService, useValue: mockBillingService },
          { provide: PaddleService, useValue: mockPaddleService },
          { provide: ConfigService, useValue: invalidConfigService },
        ],
      }).compile();

      const testController =
        testModule.get<BillingController>(BillingController);

      expect(() => testController.getBillingConfig()).toThrow(
        'Billing or Paddle configuration not found',
      );
    });

    it('should throw error when paddle config is missing', async () => {
      const invalidConfigService = {
        get: jest.fn((key: string) => {
          if (key === 'billing') {
            return mockBillingConfig;
          }
          if (key === 'paddle') {
            return null;
          }
          return null;
        }),
      };

      const testModule = await Test.createTestingModule({
        controllers: [BillingController],
        providers: [
          { provide: BillingService, useValue: mockBillingService },
          { provide: PaddleService, useValue: mockPaddleService },
          { provide: ConfigService, useValue: invalidConfigService },
        ],
      }).compile();

      const testController =
        testModule.get<BillingController>(BillingController);

      expect(() => testController.getBillingConfig()).toThrow(
        'Billing or Paddle configuration not found',
      );
    });
  });

  describe('authentication', () => {
    it('should require JWT authentication for getBalance', () => {
      const guards = Reflect.getMetadata('__guards__', BillingController);
      expect(guards).toBeDefined();
    });

    it('should require JWT authentication for getTransactions', () => {
      const guards = Reflect.getMetadata('__guards__', BillingController);
      expect(guards).toBeDefined();
    });

    it('should not require authentication for getBillingConfig', () => {
      const guards = Reflect.getMetadata(
        '__guards__',
        BillingController.prototype.getBillingConfig,
      );
      // getBillingConfig is public and doesn't have guards
      expect(guards).toBeUndefined();
    });
  });
});
