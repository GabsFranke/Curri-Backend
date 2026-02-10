import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaddleWebhookController } from './paddle.webhook.controller';
import { PaddleService } from './paddle.service';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { SubscriptionService } from '../subscription/subscription.service';
import {
  ProcessedEventStatus,
  SubscriptionStatus,
  SubscriptionTier,
  TransactionType,
} from '@prisma/client';

describe('PaddleWebhookController Integration Tests', () => {
  let controller: PaddleWebhookController;
  let paddleService: any;
  let billingService: any;
  let prismaService: any;
  let loggerService: any;

  const mockPaddleConfig = {
    apiKey: 'test_api_key',
    webhookSecret: 'test_webhook_secret',
    environment: 'sandbox',
    oneTimePrices: [
      { priceId: 'pri_onetime_3', amountCents: 300, displayOrder: 1 },
      { priceId: 'pri_onetime_6', amountCents: 600, displayOrder: 2 },
      { priceId: 'pri_onetime_10', amountCents: 1000, displayOrder: 3 },
      { priceId: 'pri_onetime_25', amountCents: 2500, displayOrder: 4 },
    ],
    subscriptionPrices: [
      {
        priceId: 'pri_sub_basic',
        tier: 'BASIC',
        creditsCents: 300,
        price: 3,
        billingIntervalMonths: 1,
        displayOrder: 1,
      },
      {
        priceId: 'pri_sub_standard',
        tier: 'STANDARD',
        creditsCents: 600,
        price: 6,
        billingIntervalMonths: 1,
        displayOrder: 2,
      },
      {
        priceId: 'pri_sub_premium',
        tier: 'PREMIUM',
        creditsCents: 1000,
        price: 10,
        billingIntervalMonths: 1,
        displayOrder: 3,
      },
      {
        priceId: 'pri_sub_pro',
        tier: 'PRO',
        creditsCents: 2500,
        price: 25,
        billingIntervalMonths: 1,
        displayOrder: 4,
      },
    ],
  };

  const mockSubscriptionConfig = {
    tiers: [
      {
        tier: 'FREE',
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description: 'Pay as you go - Purchase credits when needed',
      },
      {
        tier: 'BASIC',
        monthlyCreditsCents: 300,
        pricePerMonth: 3,
        description: '$3/month - Get $3 in credits monthly',
        priceIdKey: 'basic',
      },
      {
        tier: 'STANDARD',
        monthlyCreditsCents: 600,
        pricePerMonth: 6,
        description: '$6/month - Get $6 in credits monthly',
        priceIdKey: 'standard',
      },
      {
        tier: 'PREMIUM',
        monthlyCreditsCents: 1000,
        pricePerMonth: 10,
        description: '$10/month - Get $10 in credits monthly',
        priceIdKey: 'premium',
      },
      {
        tier: 'PRO',
        monthlyCreditsCents: 2500,
        pricePerMonth: 25,
        description: '$25/month - Get $25 in credits monthly',
        priceIdKey: 'pro',
      },
    ],
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'paddle') {
        return mockPaddleConfig;
      }
      if (key === 'subscription') {
        return mockSubscriptionConfig;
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
    const mockPaddleService = {
      verifyWebhookSignature: jest.fn(),
      unmarshalWebhook: jest.fn(),
    };

    const mockBillingService = {
      addBalance: jest.fn(),
      deductBalance: jest.fn(),
      refundBalance: jest.fn(),
      clearSubscriptionCredits: jest.fn(),
    };

    const mockSubscriptionService = {
      mapPaddleStatus: jest.fn((status: string) => {
        switch (status.toLowerCase()) {
          case 'active':
            return SubscriptionStatus.ACTIVE;
          case 'canceled':
            return SubscriptionStatus.CANCELED;
          case 'trialing':
            return SubscriptionStatus.TRIALING;
          case 'past_due':
            return SubscriptionStatus.PASTDUE;
          default:
            return SubscriptionStatus.INCOMPLETE;
        }
      }),
    };

    const mockPrismaService = {
      processedPaddleEvent: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      subscription: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      transaction: {
        findFirst: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaddleWebhookController],
      providers: [
        {
          provide: PaddleService,
          useValue: mockPaddleService,
        },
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
        {
          provide: SubscriptionService,
          useValue: mockSubscriptionService,
        },
      ],
    }).compile();

    controller = module.get<PaddleWebhookController>(PaddleWebhookController);
    paddleService = module.get(PaddleService);
    billingService = module.get(BillingService);
    prismaService = module.get(PrismaService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Webhook Signature Verification', () => {
    it('should reject webhook with invalid signature', async () => {
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'invalid_signature';

      paddleService.verifyWebhookSignature.mockResolvedValue(false);

      const req = { rawBody, body: {} } as any;

      await expect(controller.handleWebhook(req, signature)).rejects.toThrow(
        BadRequestException,
      );

      expect(paddleService.verifyWebhookSignature).toHaveBeenCalledWith(
        rawBody,
        signature,
      );
    });

    it('should accept webhook with valid signature', async () => {
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'valid_signature';
      const eventId = 'evt_123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'unknown.event',
        data: {},
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      const req = { rawBody, body: {} } as any;

      const result = await controller.handleWebhook(req, signature);

      expect(result).toEqual({ received: true });
      expect(paddleService.verifyWebhookSignature).toHaveBeenCalled();
    });
  });

  describe('Idempotency Handling', () => {
    it('should skip processing for already completed events', async () => {
      const eventId = 'evt_duplicate_123';
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'valid_signature';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          items: [{ priceId: 'pri_test_10' }],
          customData: { auth0_user_id: 'auth0|123' },
        },
      });

      // Event already processed
      prismaService.processedPaddleEvent.findUnique.mockResolvedValue({
        event_id: eventId,
        status: ProcessedEventStatus.COMPLETED,
      });

      const req = { rawBody, body: {} } as any;

      const result = await controller.handleWebhook(req, signature);

      expect(result).toEqual({ received: true });
      expect(billingService.addBalance).not.toHaveBeenCalled();
      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('already processed'),
      );
    });

    it('should reprocess events with PROCESSING or FAILED status', async () => {
      const eventId = 'evt_retry_123';
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'valid_signature';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          items: [{ priceId: 'pri_onetime_10' }],
          customData: { auth0_user_id: 'auth0|123' },
          details: { totals: { total: '1000' } },
        },
      });

      // Event was processing but failed
      prismaService.processedPaddleEvent.findUnique.mockResolvedValue({
        event_id: eventId,
        status: ProcessedEventStatus.FAILED,
      });

      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody, body: {} } as any;

      const result = await controller.handleWebhook(req, signature);

      expect(result).toEqual({ received: true });
      expect(billingService.addBalance).toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('reprocessing'),
      );
    });

    it('should mark event as PROCESSING before handling', async () => {
      const eventId = 'evt_new_123';
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'valid_signature';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          items: [{ priceId: 'pri_onetime_10' }],
          customData: { auth0_user_id: 'auth0|123' },
          details: { totals: { total: '1000' } },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody, body: {} } as any;

      await controller.handleWebhook(req, signature);

      expect(prismaService.processedPaddleEvent.upsert).toHaveBeenCalledWith({
        where: { event_id: eventId },
        create: {
          event_id: eventId,
          status: ProcessedEventStatus.PROCESSING,
        },
        update: {
          status: ProcessedEventStatus.PROCESSING,
        },
      });
    });

    it('should mark event as COMPLETED after successful processing', async () => {
      const eventId = 'evt_success_123';
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'valid_signature';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          items: [{ priceId: 'pri_onetime_10' }],
          customData: { auth0_user_id: 'auth0|123' },
          details: { totals: { total: '1000' } },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody, body: {} } as any;

      await controller.handleWebhook(req, signature);

      expect(prismaService.processedPaddleEvent.update).toHaveBeenCalledWith({
        where: { event_id: eventId },
        data: {
          status: ProcessedEventStatus.COMPLETED,
          processed_at: expect.any(Date),
        },
      });
    });

    it('should mark event as FAILED when processing throws error', async () => {
      const eventId = 'evt_error_123';
      const rawBody = JSON.stringify({ event_type: 'transaction.completed' });
      const signature = 'valid_signature';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        data: {
          id: 'txn_123',
          items: [{ priceId: 'pri_test_10' }],
          customData: { auth0_user_id: 'auth0|123' },
          details: { totals: { total: '1000' } },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockRejectedValue(new Error('Database error'));

      const req = { rawBody, body: {} } as any;

      await expect(controller.handleWebhook(req, signature)).rejects.toThrow();

      expect(prismaService.processedPaddleEvent.update).toHaveBeenCalledWith({
        where: { event_id: eventId },
        data: {
          status: ProcessedEventStatus.FAILED,
          processed_at: expect.any(Date),
        },
      });
    });
  });

  describe('transaction.completed Event', () => {
    it('should add balance for $3 purchase', async () => {
      const eventId = 'evt_purchase_3';
      const auth0UserId = 'auth0|user123';
      const transactionId = 'txn_purchase_3';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: transactionId,
          status: 'completed',
          customerId: 'ctm_123',
          items: [
            {
              priceId: 'pri_onetime_3',
              price: {
                id: 'pri_onetime_3',
                description: '$3 purchase',
                unitPrice: { amount: '300', currencyCode: 'USD' },
              },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: auth0UserId },
          details: {
            totals: {
              total: '300',
              subtotal: '300',
              tax: '0',
              credit: '0',
              balance: '0',
              discount: '0',
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(billingService.addBalance).toHaveBeenCalledWith(auth0UserId, 300, {
        description: 'One-time purchase: $3.00',
        paddleTransactionId: transactionId,
      });
    });

    it('should add balance for $10 purchase', async () => {
      const eventId = 'evt_purchase_10';
      const auth0UserId = 'auth0|user456';
      const transactionId = 'txn_purchase_10';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: transactionId,
          status: 'completed',
          customerId: 'ctm_123',
          items: [
            {
              priceId: 'pri_onetime_10',
              price: {
                id: 'pri_onetime_10',
                description: '$10 purchase',
                unitPrice: { amount: '1000', currencyCode: 'USD' },
              },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: auth0UserId },
          details: {
            totals: {
              total: '1000',
              subtotal: '1000',
              tax: '0',
              credit: '0',
              balance: '0',
              discount: '0',
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(billingService.addBalance).toHaveBeenCalledWith(
        auth0UserId,
        1000,
        expect.objectContaining({
          description: 'One-time purchase: $10.00',
        }),
      );
    });

    it('should throw error when auth0_user_id is missing', async () => {
      const eventId = 'evt_no_user';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: 'txn_123',
          status: 'completed',
          customerId: 'ctm_123',
          items: [
            {
              priceId: 'pri_onetime_10',
              price: {
                id: 'pri_onetime_10',
                description: '$10 purchase',
                unitPrice: { amount: '1000', currencyCode: 'USD' },
              },
              quantity: 1,
            },
          ],
          customData: {}, // Missing auth0_user_id
          details: {
            totals: {
              total: '1000',
              subtotal: '1000',
              tax: '0',
              credit: '0',
              balance: '0',
              discount: '0',
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      const req = { rawBody: '{}', body: {} } as any;

      await expect(controller.handleWebhook(req, 'signature')).rejects.toThrow(
        'No auth0_user_id in transaction custom data',
      );
    });

    it('should process transaction with unknown price ID using total amount', async () => {
      const eventId = 'evt_unknown_price';
      const auth0UserId = 'auth0|123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: 'txn_123',
          status: 'completed',
          customerId: 'ctm_123',
          items: [
            {
              priceId: 'pri_unknown',
              price: {
                id: 'pri_unknown',
                description: 'Unknown purchase',
                unitPrice: { amount: '1000', currencyCode: 'USD' },
              },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: auth0UserId },
          details: {
            totals: {
              total: '1000',
              subtotal: '1000',
              tax: '0',
              credit: '0',
              balance: '0',
              discount: '0',
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      // Should still process using the total amount from Paddle
      expect(billingService.addBalance).toHaveBeenCalledWith(
        auth0UserId,
        1000,
        expect.objectContaining({
          description: 'One-time purchase: $10.00',
        }),
      );
    });
  });

  describe('transaction.refunded Event', () => {
    it('should deduct refunded amount from balance', async () => {
      const eventId = 'evt_refund_123';
      const auth0UserId = 'auth0|user789';
      const transactionId = 'txn_refund_123';
      const refundAmount = '1000'; // $10.00 in cents

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.refunded',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: transactionId,
          status: 'refunded',
          customerId: 'ctm_123',
          items: [
            {
              price: { id: 'pri_onetime_10' },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: auth0UserId },
          details: {
            totals: {
              total: refundAmount,
              refund: refundAmount,
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.refundBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(billingService.refundBalance).toHaveBeenCalledWith(
        auth0UserId,
        1000,
        {
          description: `Refund for transaction ${transactionId}`,
          paddleTransactionId: transactionId,
        },
      );
    });

    it('should handle partial refunds', async () => {
      const eventId = 'evt_partial_refund';
      const auth0UserId = 'auth0|user999';
      const refundAmount = '500'; // $5.00 partial refund

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.refunded',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: 'txn_partial',
          status: 'refunded',
          customerId: 'ctm_123',
          items: [
            {
              price: { id: 'pri_onetime_10' },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: auth0UserId },
          details: {
            totals: {
              total: refundAmount,
              refund: refundAmount,
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.refundBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(billingService.refundBalance).toHaveBeenCalledWith(
        auth0UserId,
        500,
        expect.any(Object),
      );
    });

    it('should throw error when refund amount is invalid', async () => {
      const eventId = 'evt_invalid_refund';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.refunded',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: 'txn_123',
          status: 'refunded',
          customerId: 'ctm_123',
          items: [
            {
              price: { id: 'pri_onetime_10' },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: 'auth0|123' },
          details: {
            totals: {
              total: 'invalid',
              refund: 'invalid',
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      const req = { rawBody: '{}', body: {} } as any;

      await expect(controller.handleWebhook(req, 'signature')).rejects.toThrow(
        'Invalid refund amount',
      );
    });
  });

  describe('subscription.created Event', () => {
    it('should create subscription and add initial credits', async () => {
      const eventId = 'evt_sub_created';
      const auth0UserId = 'auth0|subscriber1';
      const subscriptionId = 'sub_123';
      const priceId = 'pri_sub_standard';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.created',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: priceId,
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
          customData: { auth0_user_id: auth0UserId },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      prismaService.subscription.upsert.mockResolvedValue({});
      prismaService.transaction.findFirst.mockResolvedValue(null);
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.upsert).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        create: {
          paddle_subscription_id: subscriptionId,
          auth0_user_id: auth0UserId,
          paddle_plan_id: priceId,
          status: SubscriptionStatus.ACTIVE,
          tier: SubscriptionTier.STANDARD,
          current_period_start: new Date('2024-01-01T00:00:00Z'),
          current_period_end: new Date('2024-02-01T00:00:00Z'),
        },
        update: {
          paddle_plan_id: priceId,
          status: SubscriptionStatus.ACTIVE,
          tier: SubscriptionTier.STANDARD,
          current_period_start: new Date('2024-01-01T00:00:00Z'),
          current_period_end: new Date('2024-02-01T00:00:00Z'),
        },
      });

      expect(billingService.addBalance).toHaveBeenCalledWith(auth0UserId, 600, {
        description: 'STANDARD subscription - Initial monthly credits',
        paddleSubscriptionId: subscriptionId,
      });
    });

    it('should map different price IDs to correct tiers', async () => {
      const testCases = [
        {
          priceId: 'pri_sub_basic',
          tier: SubscriptionTier.BASIC,
          credits: 300,
        },
        {
          priceId: 'pri_sub_standard',
          tier: SubscriptionTier.STANDARD,
          credits: 600,
        },
        {
          priceId: 'pri_sub_premium',
          tier: SubscriptionTier.PREMIUM,
          credits: 1000,
        },
        { priceId: 'pri_sub_pro', tier: SubscriptionTier.PRO, credits: 2500 },
      ];

      for (const testCase of testCases) {
        jest.clearAllMocks();

        paddleService.verifyWebhookSignature.mockResolvedValue(true);
        paddleService.unmarshalWebhook.mockResolvedValue({
          eventId: `evt_${testCase.priceId}`,
          eventType: 'subscription.created',
          occurredAt: '2024-01-01T00:00:00Z',
          data: {
            id: 'sub_test',
            status: 'active',
            customerId: 'ctm_123',
            items: [
              {
                price: {
                  id: testCase.priceId,
                  description: `${testCase.tier} Plan`,
                  billingCycle: { interval: 'month', frequency: 1 },
                },
                quantity: 1,
              },
            ],
            currentBillingPeriod: {
              startsAt: '2024-01-01T00:00:00Z',
              endsAt: '2024-02-01T00:00:00Z',
            },
            customData: { auth0_user_id: 'auth0|test' },
          },
        });

        prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
        prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
        prismaService.processedPaddleEvent.update.mockResolvedValue({});
        prismaService.subscription.upsert.mockResolvedValue({});
        prismaService.transaction.findFirst.mockResolvedValue(null);
        billingService.addBalance.mockResolvedValue(undefined);

        const req = { rawBody: '{}', body: {} } as any;

        await controller.handleWebhook(req, 'signature');

        expect(prismaService.subscription.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            create: expect.objectContaining({
              tier: testCase.tier,
            }),
          }),
        );

        expect(billingService.addBalance).toHaveBeenCalledWith(
          'auth0|test',
          testCase.credits,
          expect.any(Object),
        );
      }
    });
  });

  describe('subscription.activated Event', () => {
    it('should add monthly credits on subscription renewal', async () => {
      const eventId = 'evt_sub_activated';
      const subscriptionId = 'sub_renewal_123';
      const auth0UserId = 'auth0|subscriber2';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.activated',
        occurredAt: '2024-02-01T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_premium',
                description: 'Premium Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-02-01T00:00:00Z',
            endsAt: '2024-03-01T00:00:00Z',
          },
          customData: { auth0_user_id: auth0UserId },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      // Mock existing subscription with an older period (to trigger renewal logic)
      prismaService.subscription.findUnique.mockResolvedValue({
        paddle_subscription_id: subscriptionId,
        auth0_user_id: auth0UserId,
        tier: SubscriptionTier.PREMIUM,
        current_period_start: new Date('2024-01-01T00:00:00Z'), // Older period
        current_period_end: new Date('2024-02-01T00:00:00Z'),
        updated_at: new Date('2024-01-01T00:00:00Z'),
      });

      // Mock existing initial credit transaction (indicates this is a renewal)
      prismaService.transaction.findFirst.mockResolvedValue({
        id: 1,
        type: 'SUBSCRIPTION_CREDIT',
        description: 'PREMIUM subscription - Initial monthly credits',
      });

      prismaService.subscription.update.mockResolvedValue({
        paddle_subscription_id: subscriptionId,
        auth0_user_id: auth0UserId,
        tier: SubscriptionTier.PREMIUM,
      });
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          current_period_start: new Date('2024-02-01T00:00:00Z'),
          current_period_end: new Date('2024-03-01T00:00:00Z'),
          status: SubscriptionStatus.ACTIVE,
        },
      });

      expect(billingService.addBalance).toHaveBeenCalledWith(
        auth0UserId,
        1000,
        expect.objectContaining({
          description: expect.stringContaining(
            'PREMIUM subscription - Monthly credits',
          ),
          paddleSubscriptionId: subscriptionId,
        }),
      );
    });
  });

  describe('subscription.updated Event', () => {
    it('should handle subscription upgrade with prorated credits', async () => {
      const eventId = 'evt_sub_upgrade';
      const subscriptionId = 'sub_upgrade_123';
      const auth0UserId = 'auth0|upgrader';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.updated',
        occurredAt: '2024-01-15T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_premium',
                description: 'Premium Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ], // Upgraded to PREMIUM
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      // Existing subscription at BASIC tier
      prismaService.subscription.findUnique.mockResolvedValue({
        paddle_subscription_id: subscriptionId,
        auth0_user_id: auth0UserId,
        tier: SubscriptionTier.BASIC,
        paddle_plan_id: 'pri_sub_basic',
        cancel_at_period_end: false,
        updated_at: new Date('2024-01-01T00:00:00Z'),
      });

      prismaService.subscription.update.mockResolvedValue({});
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          paddle_plan_id: 'pri_sub_premium',
          tier: SubscriptionTier.PREMIUM,
          status: SubscriptionStatus.ACTIVE,
          cancel_at_period_end: false,
        },
      });

      // Should add prorated credits for upgrade
      expect(billingService.addBalance).toHaveBeenCalledWith(
        auth0UserId,
        1000,
        expect.objectContaining({
          description: expect.stringContaining('upgrade to PREMIUM'),
        }),
      );
    });

    it('should handle subscription downgrade without removing balance', async () => {
      const eventId = 'evt_sub_downgrade';
      const subscriptionId = 'sub_downgrade_123';
      const auth0UserId = 'auth0|downgrader';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.updated',
        occurredAt: '2024-01-15T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_basic',
                description: 'Basic Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ], // Downgraded to BASIC
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      // Existing subscription at PREMIUM tier
      prismaService.subscription.findUnique.mockResolvedValue({
        paddle_subscription_id: subscriptionId,
        auth0_user_id: auth0UserId,
        tier: SubscriptionTier.PREMIUM,
        paddle_plan_id: 'pri_sub_premium',
        cancel_at_period_end: false,
        updated_at: new Date('2024-01-01T00:00:00Z'),
      });

      prismaService.subscription.update.mockResolvedValue({});

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          paddle_plan_id: 'pri_sub_basic',
          tier: SubscriptionTier.BASIC,
          status: SubscriptionStatus.ACTIVE,
          cancel_at_period_end: false,
        },
      });

      // Should NOT deduct balance on downgrade
      expect(billingService.deductBalance).not.toHaveBeenCalled();
      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining(
          'downgraded to BASIC, user keeps existing balance',
        ),
      );
    });

    it('should create subscription if not found during update', async () => {
      const eventId = 'evt_sub_update_new';
      const subscriptionId = 'sub_new_123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.updated',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_standard',
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
          customData: { auth0_user_id: 'auth0|new' },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      // Subscription not found
      prismaService.subscription.findUnique.mockResolvedValue(null);
      prismaService.subscription.upsert.mockResolvedValue({});
      prismaService.transaction.findFirst.mockResolvedValue(null);
      billingService.addBalance.mockResolvedValue(undefined);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('not found, creating new record'),
      );
      expect(prismaService.subscription.upsert).toHaveBeenCalled();
    });
  });

  describe('subscription.canceled Event', () => {
    it('should update subscription status to CANCELED', async () => {
      const eventId = 'evt_sub_canceled';
      const subscriptionId = 'sub_cancel_123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.canceled',
        occurredAt: '2024-01-15T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'canceled',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_standard',
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      prismaService.subscription.findUnique.mockResolvedValue({
        auth0_user_id: 'auth0|user123',
      });
      prismaService.subscription.update.mockResolvedValue({});
      billingService.clearSubscriptionCredits.mockResolvedValue(600);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          status: SubscriptionStatus.CANCELED,
          cancel_at_period_end: false,
          canceled_at: expect.any(Date),
        },
      });

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('fully canceled'),
      );
    });
  });

  describe('subscription.paused Event', () => {
    it('should update subscription status when paused', async () => {
      const eventId = 'evt_sub_paused';
      const subscriptionId = 'sub_pause_123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.paused',
        occurredAt: '2024-01-15T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'paused',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_standard',
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      prismaService.subscription.update.mockResolvedValue({});

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          status: SubscriptionStatus.CANCELED,
        },
      });
    });
  });

  describe('subscription.resumed Event', () => {
    it('should update subscription status to ACTIVE when resumed', async () => {
      const eventId = 'evt_sub_resumed';
      const subscriptionId = 'sub_resume_123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.resumed',
        occurredAt: '2024-01-15T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_standard',
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      prismaService.subscription.update.mockResolvedValue({});

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          status: SubscriptionStatus.ACTIVE,
        },
      });
    });
  });

  describe('subscription.past_due Event', () => {
    it('should update subscription status to PASTDUE', async () => {
      const eventId = 'evt_sub_past_due';
      const subscriptionId = 'sub_pastdue_123';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.past_due',
        occurredAt: '2024-01-15T00:00:00Z',
        data: {
          id: subscriptionId,
          status: 'past_due',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_standard',
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      prismaService.subscription.findUnique.mockResolvedValue({
        auth0_user_id: 'auth0|user123',
      });
      prismaService.subscription.update.mockResolvedValue({});
      billingService.clearSubscriptionCredits.mockResolvedValue(600);

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(prismaService.subscription.update).toHaveBeenCalledWith({
        where: { paddle_subscription_id: subscriptionId },
        data: {
          status: SubscriptionStatus.PASTDUE,
        },
      });

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('past_due'),
      );
    });
  });

  describe('Unknown Event Types', () => {
    it('should log warning for unhandled event types', async () => {
      const eventId = 'evt_unknown';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'unknown.event.type',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {},
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});

      const req = { rawBody: '{}', body: {} } as any;

      await controller.handleWebhook(req, 'signature');

      expect(loggerService.debug).toHaveBeenCalledWith(
        'Unhandled webhook event type: unknown.event.type',
      );
    });
  });

  describe('Error Handling', () => {
    it('should throw error and mark event as FAILED when billing service fails', async () => {
      const eventId = 'evt_billing_error';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'transaction.completed',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: 'txn_123',
          status: 'completed',
          customerId: 'ctm_123',
          items: [
            {
              priceId: 'pri_onetime_10',
              price: {
                id: 'pri_onetime_10',
                description: '$10 purchase',
                unitPrice: { amount: '1000', currencyCode: 'USD' },
              },
              quantity: 1,
            },
          ],
          customData: { auth0_user_id: 'auth0|123' },
          details: {
            totals: {
              total: '1000',
              subtotal: '1000',
              tax: '0',
              credit: '0',
              balance: '0',
              discount: '0',
              currencyCode: 'USD',
            },
          },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      billingService.addBalance.mockRejectedValue(
        new Error('Database connection failed'),
      );

      const req = { rawBody: '{}', body: {} } as any;

      await expect(
        controller.handleWebhook(req, 'signature'),
      ).rejects.toThrow();

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Error processing webhook event'),
        expect.any(String),
      );
    });

    it('should throw error when database operations fail', async () => {
      const eventId = 'evt_db_error';

      paddleService.verifyWebhookSignature.mockResolvedValue(true);
      paddleService.unmarshalWebhook.mockResolvedValue({
        eventId,
        eventType: 'subscription.created',
        occurredAt: '2024-01-01T00:00:00Z',
        data: {
          id: 'sub_123',
          status: 'active',
          customerId: 'ctm_123',
          items: [
            {
              price: {
                id: 'pri_sub_standard',
                description: 'Standard Plan',
                billingCycle: { interval: 'month', frequency: 1 },
              },
              quantity: 1,
            },
          ],
          currentBillingPeriod: {
            startsAt: '2024-01-01T00:00:00Z',
            endsAt: '2024-02-01T00:00:00Z',
          },
          customData: { auth0_user_id: 'auth0|123' },
        },
      });

      prismaService.processedPaddleEvent.findUnique.mockResolvedValue(null);
      prismaService.processedPaddleEvent.upsert.mockResolvedValue({});
      prismaService.processedPaddleEvent.update.mockResolvedValue({});
      prismaService.subscription.upsert.mockRejectedValue(
        new Error('Unique constraint violation'),
      );

      const req = { rawBody: '{}', body: {} } as any;

      await expect(controller.handleWebhook(req, 'signature')).rejects.toThrow(
        'Unique constraint violation',
      );
    });
  });
});
