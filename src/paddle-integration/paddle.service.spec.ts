import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PaddleService } from './paddle.service';
import { Paddle } from '@paddle/paddle-node-sdk';

// Mock the Paddle SDK
jest.mock('@paddle/paddle-node-sdk', () => {
  return {
    Paddle: jest.fn().mockImplementation(() => ({
      customers: {
        list: jest.fn(),
        create: jest.fn(),
      },
      transactions: {
        create: jest.fn(),
      },
      webhooks: {
        unmarshal: jest.fn(),
      },
    })),
    Environment: {
      sandbox: 'sandbox',
      production: 'production',
    },
  };
});

describe('PaddleService', () => {
  let service: PaddleService;
  let configService: ConfigService;
  let mockPaddle: any;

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

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'paddle') {
        return mockPaddleConfig;
      }
      return null;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaddleService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<PaddleService>(PaddleService);
    configService = module.get<ConfigService>(ConfigService);

    // Get the mocked Paddle instance
    mockPaddle = (service as any).paddle;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('initialization', () => {
    it('should initialize Paddle SDK with correct configuration', () => {
      expect(configService.get).toHaveBeenCalledWith('paddle');
      expect(service).toBeDefined();
      expect(Paddle).toHaveBeenCalledWith('test_api_key', {
        environment: 'sandbox',
      });
    });

    it('should throw error if PADDLE_API_KEY is missing', () => {
      const invalidConfigService = {
        get: jest.fn(() => ({
          apiKey: undefined,
          webhookSecret: 'test_secret',
          environment: 'sandbox',
        })),
      };

      expect(() => {
        new PaddleService(invalidConfigService as any);
      }).toThrow('PADDLE_API_KEY is required but not configured');
    });

    it('should initialize in production mode when configured', () => {
      jest.clearAllMocks();

      const prodConfigService = {
        get: jest.fn(() => ({
          ...mockPaddleConfig,
          environment: 'production',
        })),
      };

      new PaddleService(prodConfigService as any);

      expect(Paddle).toHaveBeenCalledWith('test_api_key', {
        environment: 'production',
      });
    });
  });

  describe('createOrGetCustomer', () => {
    const auth0UserId = 'auth0|123456';
    const email = 'test@example.com';

    it('should return existing customer ID from cache', async () => {
      // Pre-populate cache
      const cachedCustomerId = 'ctm_cached_123';
      (service as any).customerCache.set(auth0UserId, cachedCustomerId);

      const result = await service.createOrGetCustomer(auth0UserId, email);

      expect(result).toBe(cachedCustomerId);
      expect(mockPaddle.customers.list).not.toHaveBeenCalled();
    });

    it('should find and return existing customer by email', async () => {
      const existingCustomer = {
        id: 'ctm_existing_123',
        email,
      };

      // Mock async iterator for customers.list
      mockPaddle.customers.list.mockReturnValue({
        [Symbol.asyncIterator]: async function* () {
          yield existingCustomer;
        },
      });

      const result = await service.createOrGetCustomer(auth0UserId, email);

      expect(result).toBe(existingCustomer.id);
      expect(mockPaddle.customers.list).toHaveBeenCalledWith({
        email: [email],
      });
      // Verify cache was updated
      expect((service as any).customerCache.get(auth0UserId)).toBe(
        existingCustomer.id,
      );
    });

    it('should create new customer if not found', async () => {
      const newCustomer = {
        id: 'ctm_new_123',
        email,
        customData: {
          auth0_user_id: auth0UserId,
        },
      };

      // Mock empty async iterator (no existing customers)
      mockPaddle.customers.list.mockReturnValue({
        [Symbol.asyncIterator]: async function* () {
          // Empty - no customers found
        },
      });

      mockPaddle.customers.create.mockResolvedValue(newCustomer);

      const result = await service.createOrGetCustomer(auth0UserId, email);

      expect(result).toBe(newCustomer.id);
      expect(mockPaddle.customers.create).toHaveBeenCalledWith({
        email,
        customData: {
          auth0_user_id: auth0UserId,
        },
      });
      // Verify cache was updated
      expect((service as any).customerCache.get(auth0UserId)).toBe(
        newCustomer.id,
      );
    });

    it('should throw error when customer creation fails', async () => {
      const error = new Error('Paddle API error');

      // Mock empty async iterator
      mockPaddle.customers.list.mockReturnValue({
        [Symbol.asyncIterator]: async function* () {
          // Empty
        },
      });

      mockPaddle.customers.create.mockRejectedValue(error);

      await expect(
        service.createOrGetCustomer(auth0UserId, email),
      ).rejects.toThrow('Paddle API error');
    });

    it('should throw error when customer lookup fails', async () => {
      const error = new Error('Network error');

      mockPaddle.customers.list.mockReturnValue({
        [Symbol.asyncIterator]: async function* () {
          throw error;
        },
      });

      await expect(
        service.createOrGetCustomer(auth0UserId, email),
      ).rejects.toThrow('Network error');
    });
  });

  describe('createTransaction', () => {
    const auth0UserId = 'auth0|123456';
    const email = 'test@example.com';
    const priceId = 'pri_test_10';
    const customerId = 'ctm_123';

    beforeEach(() => {
      // Mock createOrGetCustomer to return a customer ID
      jest.spyOn(service, 'createOrGetCustomer').mockResolvedValue(customerId);
    });

    it('should create transaction and return checkout URL', async () => {
      const mockTransaction = {
        id: 'txn_123',
        checkout: {
          url: 'https://checkout.paddle.com/test',
        },
      };

      mockPaddle.transactions.create.mockResolvedValue(mockTransaction);

      const result = await service.createTransaction(
        auth0UserId,
        email,
        priceId,
      );

      expect(result).toEqual({
        checkoutUrl: 'https://checkout.paddle.com/test',
        transactionId: 'txn_123',
      });

      expect(service.createOrGetCustomer).toHaveBeenCalledWith(
        auth0UserId,
        email,
      );
      expect(mockPaddle.transactions.create).toHaveBeenCalledWith({
        items: [
          {
            priceId,
            quantity: 1,
          },
        ],
        customerId,
        customData: {
          auth0_user_id: auth0UserId,
        },
      });
    });

    it('should throw error when checkout URL is missing', async () => {
      const mockTransaction = {
        id: 'txn_123',
        checkout: null, // No checkout object
      };

      mockPaddle.transactions.create.mockResolvedValue(mockTransaction);

      await expect(
        service.createTransaction(auth0UserId, email, priceId),
      ).rejects.toThrow(
        'Paddle transaction created but no checkout URL returned',
      );
    });

    it('should throw error when transaction creation fails', async () => {
      const error = new Error('Paddle API error');

      mockPaddle.transactions.create.mockRejectedValue(error);

      await expect(
        service.createTransaction(auth0UserId, email, priceId),
      ).rejects.toThrow('Paddle API error');
    });

    it('should handle customer creation failure', async () => {
      const error = new Error('Customer creation failed');

      jest.spyOn(service, 'createOrGetCustomer').mockRejectedValue(error);

      await expect(
        service.createTransaction(auth0UserId, email, priceId),
      ).rejects.toThrow('Customer creation failed');

      expect(mockPaddle.transactions.create).not.toHaveBeenCalled();
    });

    it('should create transaction with different price IDs', async () => {
      const mockTransaction = {
        id: 'txn_456',
        checkout: {
          url: 'https://checkout.paddle.com/test2',
        },
      };

      mockPaddle.transactions.create.mockResolvedValue(mockTransaction);

      const differentPriceId = 'pri_test_25';
      await service.createTransaction(auth0UserId, email, differentPriceId);

      expect(mockPaddle.transactions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [
            {
              priceId: differentPriceId,
              quantity: 1,
            },
          ],
        }),
      );
    });
  });

  describe('verifyWebhookSignature', () => {
    const rawBody = '{"event_type":"transaction.completed","data":{}}';
    const signature = 'ts=1234567890;h1=signature_hash';

    it('should return true for valid webhook signature', async () => {
      const mockEvent = {
        eventType: 'transaction.completed',
        data: {},
      };

      mockPaddle.webhooks.unmarshal.mockResolvedValue(mockEvent);

      const result = await service.verifyWebhookSignature(rawBody, signature);

      expect(result).toBe(true);
      expect(mockPaddle.webhooks.unmarshal).toHaveBeenCalledWith(
        rawBody,
        'test_webhook_secret',
        signature,
      );
    });

    it('should return false for invalid webhook signature', async () => {
      const error = new Error('Invalid signature');

      mockPaddle.webhooks.unmarshal.mockRejectedValue(error);

      const result = await service.verifyWebhookSignature(rawBody, signature);

      expect(result).toBe(false);
    });

    it('should return false when webhook secret is not configured', async () => {
      const noSecretConfigService = {
        get: jest.fn(() => ({
          apiKey: 'test_api_key',
          webhookSecret: undefined,
          environment: 'sandbox',
        })),
      };

      const serviceWithoutSecret = new PaddleService(
        noSecretConfigService as any,
      );

      const result = await serviceWithoutSecret.verifyWebhookSignature(
        rawBody,
        signature,
      );

      expect(result).toBe(false);
    });

    it('should handle malformed webhook data', async () => {
      const error = new Error('Malformed webhook data');

      mockPaddle.webhooks.unmarshal.mockRejectedValue(error);

      const result = await service.verifyWebhookSignature(
        'invalid json',
        signature,
      );

      expect(result).toBe(false);
    });

    it('should verify different event types', async () => {
      const eventTypes = [
        'transaction.completed',
        'transaction.refunded',
        'subscription.created',
        'subscription.updated',
      ];

      for (const eventType of eventTypes) {
        const mockEvent = { eventType, data: {} };
        mockPaddle.webhooks.unmarshal.mockResolvedValue(mockEvent);

        const result = await service.verifyWebhookSignature(rawBody, signature);

        expect(result).toBe(true);
      }
    });
  });

  describe('unmarshalWebhook', () => {
    const rawBody = '{"event_type":"transaction.completed","data":{}}';
    const signature = 'ts=1234567890;h1=signature_hash';

    it('should unmarshal and return webhook event data', async () => {
      const mockEvent = {
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          status: 'completed',
        },
      };

      mockPaddle.webhooks.unmarshal.mockResolvedValue(mockEvent);

      const result = await service.unmarshalWebhook(rawBody, signature);

      expect(result).toEqual(mockEvent);
      expect(mockPaddle.webhooks.unmarshal).toHaveBeenCalledWith(
        rawBody,
        'test_webhook_secret',
        signature,
      );
    });

    it('should throw error when webhook secret is not configured', async () => {
      const noSecretConfigService = {
        get: jest.fn(() => ({
          apiKey: 'test_api_key',
          webhookSecret: undefined,
          environment: 'sandbox',
        })),
      };

      const serviceWithoutSecret = new PaddleService(
        noSecretConfigService as any,
      );

      await expect(
        serviceWithoutSecret.unmarshalWebhook(rawBody, signature),
      ).rejects.toThrow('PADDLE_WEBHOOK_SECRET is not configured');
    });

    it('should throw error when unmarshal fails', async () => {
      const error = new Error('Invalid webhook signature');

      mockPaddle.webhooks.unmarshal.mockRejectedValue(error);

      await expect(
        service.unmarshalWebhook(rawBody, signature),
      ).rejects.toThrow('Invalid webhook signature');
    });

    it('should unmarshal different webhook event types', async () => {
      const subscriptionEvent = {
        eventType: 'subscription.created',
        data: {
          id: 'sub_123',
          status: 'active',
          items: [{ priceId: 'pri_test_6' }],
        },
      };

      mockPaddle.webhooks.unmarshal.mockResolvedValue(subscriptionEvent);

      const result = await service.unmarshalWebhook(rawBody, signature);

      expect(result).toEqual(subscriptionEvent);
      expect((result as any).eventType).toBe('subscription.created');
    });

    it('should handle webhook with custom data', async () => {
      const eventWithCustomData = {
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          customData: {
            auth0_user_id: 'auth0|123456',
            metadata: 'test',
          },
        },
      };

      mockPaddle.webhooks.unmarshal.mockResolvedValue(eventWithCustomData);

      const result = await service.unmarshalWebhook(rawBody, signature);

      expect((result as any).data.customData).toEqual({
        auth0_user_id: 'auth0|123456',
        metadata: 'test',
      });
    });
  });
});
